import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	type AutoContinueSessionOwner,
	handleEvaluateAutoContinue,
} from "../../../src/auto-continue/auto-continue-evaluate-handler";
import {
	type AutoContinueRecord,
	buildAutoContinueSummaryPatch,
} from "../../../src/auto-continue/auto-continue-record";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

let dir = "";
let settingsPath = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "kanban-auto-continue-handler-"));
	settingsPath = join(dir, "auto-continue.json");
	process.env.KANBAN_AUTO_CONTINUE_SETTINGS_PATH = settingsPath;
	// Auto-continue enabled, no key: tier 0 decides and tier 1 is skipped, so the test never
	// touches the network.
	writeFileSync(settingsPath, JSON.stringify({ enabled: true, nudgeBudget: 3 }));
	delete process.env.OPENROUTER_API_KEY;
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
	delete process.env.KANBAN_AUTO_CONTINUE_SETTINGS_PATH;
	delete process.env.OPENROUTER_API_KEY;
});

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "idle",
		agentId: "cline",
		workspacePath: "/tmp/workspace",
		pid: null,
		startedAt: null,
		updatedAt: 1,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		autoContinueCount: 0,
		autoContinueCostUsd: null,
		...overrides,
	};
}

interface FakeOwner extends AutoContinueSessionOwner {
	records: AutoContinueRecord[];
	summary: RuntimeTaskSessionSummary | null;
}

/** One session owner that keeps its summary in memory, like the real implementations do. */
function createOwner(summary: RuntimeTaskSessionSummary | null): FakeOwner {
	const owner: FakeOwner = {
		records: [],
		summary,
		getSummary: () => owner.summary,
		recordAutoContinueDecision: (_taskId, record) => {
			if (!owner.summary) {
				return null;
			}
			owner.records.push(record);
			owner.summary = { ...owner.summary, ...buildAutoContinueSummaryPatch(owner.summary, record) };
			return owner.summary;
		},
	};
	return owner;
}

function createRequest(finalMessage: string | null) {
	return {
		taskId: "task-1",
		taskTitle: "Startup freeze",
		taskPrompt: "Fix it.",
		finalMessage,
		nudgesUsed: 0,
		planMode: false,
		cancelled: false,
	};
}

describe("handleEvaluateAutoContinue", () => {
	it("nudges and records a nudge when the agent reported work left", async () => {
		const owner = createOwner(createSummary());

		const response = await handleEvaluateAutoContinue({
			request: createRequest("Phase 1 done.\n\nKANBAN_STATUS: partial"),
			owners: [owner],
			sharedOpenRouterApiKey: null,
		});

		expect(response.action).toBe("continue");
		expect(response.prompt).toContain("Kanban auto-continue");
		expect(owner.records).toHaveLength(1);
		expect(owner.records[0]?.action).toBe("continue");
		expect(owner.summary?.autoContinueCount).toBe(1);
		expect(owner.summary?.lastAutoContinueDecision?.action).toBe("continue");
	});

	it("records the reason when it deliberately does not nudge", async () => {
		const owner = createOwner(createSummary());

		const response = await handleEvaluateAutoContinue({
			request: createRequest("Shipped it.\n\nKANBAN_STATUS: complete"),
			owners: [owner],
			sharedOpenRouterApiKey: null,
		});

		expect(response.action).toBe("stop");
		expect(owner.records).toHaveLength(1);
		expect(owner.summary?.lastAutoContinueDecision).toMatchObject({
			action: "stop",
			reason: "status_complete",
			source: "heuristic",
		});
		// A stop is not a nudge: the counter and its spend stay put.
		expect(owner.summary?.autoContinueCount).toBe(0);
	});

	it("records a failed evaluation instead of returning silently", async () => {
		const owner = createOwner(createSummary());
		owner.getSummary = () => {
			throw new Error("session store is gone");
		};

		const response = await handleEvaluateAutoContinue({
			request: createRequest("KANBAN_STATUS: partial"),
			owners: [owner],
			sharedOpenRouterApiKey: null,
		});

		expect(response.ok).toBe(false);
		expect(response.error).toBe("session store is gone");
		expect(owner.records[0]).toMatchObject({
			action: "stop",
			reason: "evaluate_failed",
			error: "session store is gone",
		});
	});

	it("reports when no session can record the decision", async () => {
		const response = await handleEvaluateAutoContinue({
			request: createRequest("KANBAN_STATUS: partial"),
			owners: [createOwner(null)],
			sharedOpenRouterApiKey: null,
		});

		expect(response.ok).toBe(false);
		expect(response.error).toContain("not available");
	});
});
