import { describe, expect, it } from "vitest";

import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { resolveContinueTurnPrompt } from "@/utils/task-session-continue";

function createSummary(
	state: RuntimeTaskSessionSummary["state"],
	overrides: Partial<RuntimeTaskSessionSummary> = {},
): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state,
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: 1,
		lastOutputAt: 1,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
		...overrides,
	};
}

describe("resolveContinueTurnPrompt", () => {
	it("continues a paused turn with the interrupted wording", () => {
		expect(resolveContinueTurnPrompt(createSummary("idle"), true)).toBe(
			"Continue pls, your last turn was interrupted",
		);
	});

	it("treats a deliberate stop the same as a pause", () => {
		expect(resolveContinueTurnPrompt(createSummary("interrupted"), true)).toBe(
			resolveContinueTurnPrompt(createSummary("idle"), true),
		);
	});

	it("uses its own wording for a turn that failed", () => {
		const prompt = resolveContinueTurnPrompt(createSummary("failed"), true);
		expect(prompt).toContain("failed");
		expect(prompt).not.toBe(resolveContinueTurnPrompt(createSummary("idle"), true));
	});

	it("never offers Continue for a turn that is running or finished", () => {
		expect(resolveContinueTurnPrompt(createSummary("running"), true)).toBeNull();
		expect(resolveContinueTurnPrompt(createSummary("awaiting_review"), true)).toBeNull();
	});

	it("requires a transcript, because a fresh or cleared session is also idle", () => {
		expect(resolveContinueTurnPrompt(createSummary("idle"), false)).toBeNull();
		expect(resolveContinueTurnPrompt(null, true)).toBeNull();
	});
});
