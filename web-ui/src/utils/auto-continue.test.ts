import { describe, expect, it } from "vitest";

import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import {
	describeAutoContinueDecision,
	describeAutoContinueReason,
	resolveAutoContinueDisplay,
} from "@/utils/auto-continue";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "awaiting_review",
		agentId: "cline",
		workspacePath: null,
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

function stopDecision(overrides: Partial<RuntimeTaskSessionSummary["lastAutoContinueDecision"]> = {}) {
	return {
		action: "stop" as const,
		reason: "status_complete",
		source: "heuristic" as const,
		at: 1,
		error: null,
		...overrides,
	};
}

describe("resolveAutoContinueDisplay", () => {
	it("keeps quiet stops off the card", () => {
		const summary = createSummary({ reportedKanbanStatus: "complete", lastAutoContinueDecision: stopDecision() });
		expect(resolveAutoContinueDisplay(summary)).toBeNull();
	});

	it("shows every stop in the composer diagnostics", () => {
		const summary = createSummary({ reportedKanbanStatus: "complete", lastAutoContinueDecision: stopDecision() });
		expect(resolveAutoContinueDisplay(summary, { includeQuietStops: true })).toMatchObject({
			label: "Not nudged",
			tone: "stopped",
		});
	});

	it("still prefers the nudge count", () => {
		const summary = createSummary({
			autoContinueCount: 2,
			lastAutoContinueDecision: stopDecision(),
		});
		expect(resolveAutoContinueDisplay(summary, { includeQuietStops: true })?.label).toBe("Auto-continue ×2");
	});
});

describe("describeAutoContinueReason", () => {
	it("explains a judge transport failure instead of showing the raw marker", () => {
		expect(describeAutoContinueReason("judge_failed: Decisions request failed (403)")).toBe(
			"The judge could not be reached — Decisions request failed (403)",
		);
	});
});

describe("describeAutoContinueDecision", () => {
	it("includes the judge score, the failure and the delivery outcome", () => {
		const text = describeAutoContinueDecision(
			createSummary({
				reportedKanbanStatus: "partial",
				lastAutoContinueDecision: stopDecision({
					reason: "judge_failed: Decisions request failed (403)",
					source: "judge",
					error: "Decisions request failed (403)",
					delivery: "failed",
					deliveryError: "Task session is not running.",
					judgeScore: 0.42,
				}),
			}),
		);

		expect(text).toContain("The judge could not be reached");
		expect(text).toContain("Judge: P(finished) = 0.420");
		expect(text).toContain("Nudge was not delivered: Task session is not running.");
	});
});
