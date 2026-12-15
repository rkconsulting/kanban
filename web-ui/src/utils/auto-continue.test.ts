import { describe, expect, it } from "vitest";

import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import {
	describeAutoContinueDecision,
	describeAutoContinueReason,
	resolveAutoContinueDisplay,
	resolveAutoContinueError,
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

type AutoContinueDecisionSummary = NonNullable<RuntimeTaskSessionSummary["lastAutoContinueDecision"]>;

function continueDecision(overrides: Partial<AutoContinueDecisionSummary> = {}): AutoContinueDecisionSummary {
	return {
		action: "continue",
		reason: "status_partial",
		source: "judge",
		at: 1,
		error: null,
		...overrides,
	};
}

describe("resolveAutoContinueDisplay", () => {
	it("keeps a clean stop off the badge", () => {
		const summary = createSummary({ reportedKanbanStatus: "complete", lastAutoContinueDecision: stopDecision() });
		expect(resolveAutoContinueDisplay(summary)).toBeNull();
	});

	it("stays quiet when the agent reported no status at all", () => {
		// `missing_status` is a stop with no error: the agent skipped the trailer, which is the
		// expected case for a clean turn, not a loop failure the user should be told about.
		const summary = createSummary({ lastAutoContinueDecision: stopDecision({ reason: "missing_status" }) });
		expect(resolveAutoContinueDisplay(summary)).toBeNull();
	});

	it("shows the nudge count", () => {
		const summary = createSummary({
			autoContinueCount: 2,
			lastAutoContinueDecision: stopDecision(),
		});
		expect(resolveAutoContinueDisplay(summary)).toMatchObject({ label: "Auto-continue ×2", tone: "nudged" });
	});

	it("keeps the count alone in the corner's short form", () => {
		// The card corner shares its width with the git mark and the cost pill, so the verbose
		// "Auto-continue" prefix lives in the tooltip rather than in the chip.
		const summary = createSummary({ autoContinueCount: 12, lastAutoContinueDecision: stopDecision() });

		const display = resolveAutoContinueDisplay(summary);
		expect(display).toMatchObject({ label: "Auto-continue ×12", shortLabel: "×12" });
	});

	it("does not shorten the states whose wording is the whole meaning", () => {
		const failed = createSummary({
			lastAutoContinueDecision: stopDecision({ reason: "evaluate_failed", error: "boom" }),
		});
		expect(resolveAutoContinueDisplay(failed)).toMatchObject({
			label: "Nudge failed",
			shortLabel: "Nudge failed",
		});

		const switchedOff = createSummary({ autoContinueDisabled: true });
		expect(resolveAutoContinueDisplay(switchedOff)).toMatchObject({
			label: "Nudges off",
			shortLabel: "Nudges off",
		});
	});

	it("reports a judge outage in red instead of as a quiet stop", () => {
		const summary = createSummary({
			reportedKanbanStatus: "partial",
			lastAutoContinueDecision: stopDecision({
				reason: "judge_failed: Decisions request failed (403)",
				source: "judge",
				error: "Decisions request failed (403)",
			}),
		});

		const display = resolveAutoContinueDisplay(summary);
		expect(display).toMatchObject({ label: "Nudge failed", tone: "error" });
		expect(display?.tooltip).toContain("The judge could not be reached");
	});

	it("shows the user's own switch, and lets it outrank an older failure", () => {
		const summary = createSummary({
			autoContinueDisabled: true,
			reportedKanbanStatus: "partial",
			lastAutoContinueDecision: stopDecision({
				reason: "judge_failed: Decisions request failed (403)",
				source: "judge",
				error: "Decisions request failed (403)",
			}),
		});

		// The click that set the switch has to be visible immediately; the failure is history.
		expect(resolveAutoContinueDisplay(summary)).toMatchObject({ label: "Nudges off", tone: "disabled" });
	});

	it("shows the switch even when an earlier turn was nudged", () => {
		const summary = createSummary({ autoContinueDisabled: true, autoContinueCount: 2 });
		expect(resolveAutoContinueDisplay(summary)?.label).toBe("Nudges off");
	});

	it("reports an undelivered nudge even though the nudge count moved", () => {
		const summary = createSummary({
			autoContinueCount: 1,
			lastAutoContinueDecision: continueDecision({
				delivery: "failed",
				deliveryError: "Task session is not running.",
			}),
		});

		// The error outranks the count: the count is still in the tooltip.
		expect(resolveAutoContinueDisplay(summary)).toMatchObject({ label: "Nudge failed", tone: "error" });
	});
});

describe("resolveAutoContinueError", () => {
	it("treats a clean stop as expected, not as a failure", () => {
		expect(resolveAutoContinueError(stopDecision({ reason: "missing_status" }))).toBeNull();
	});

	it("surfaces the delivery error when the nudge never landed", () => {
		expect(
			resolveAutoContinueError(
				continueDecision({ delivery: "failed", deliveryError: "Task session is not running." }),
			),
		).toBe("Task session is not running.");
	});
});

describe("describeAutoContinueReason", () => {
	it("explains a judge transport failure instead of showing the raw marker", () => {
		expect(describeAutoContinueReason("judge_failed: Decisions request failed (403)")).toBe(
			"The judge could not be reached — Decisions request failed (403)",
		);
	});

	it("explains why a turn stopped for a decision", () => {
		expect(describeAutoContinueReason("awaiting_decision")).toBe("the agent is waiting on a decision from you");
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
