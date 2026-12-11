import { describe, expect, it } from "vitest";

import {
	buildAutoContinueDeliveryPatch,
	buildAutoContinueSummaryPatch,
	buildAutoContinueSuppressionPatch,
} from "../../../src/auto-continue/auto-continue-record";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "awaiting_review",
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: 2,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		...overrides,
	};
}

describe("buildAutoContinueSummaryPatch", () => {
	it("stamps the tier-0 inputs next to the decision", () => {
		const patch = buildAutoContinueSummaryPatch(createSummary(), {
			action: "continue",
			reason: "judged",
			source: "judge",
			costUsd: 0.004,
			judgeScore: 0.31,
			marker: "partial",
			sessionState: "awaiting_review",
			planOnlyTurn: false,
			nudgesUsed: 1,
			nudgeBudget: 3,
			error: null,
		});

		expect(patch.autoContinueCount).toBe(1);
		expect(patch.lastAutoContinueDecision).toMatchObject({
			action: "continue",
			judgeScore: 0.31,
			marker: "partial",
			sessionState: "awaiting_review",
			nudgesUsed: 1,
			nudgeBudget: 3,
			delivery: null,
		});
	});
});

describe("buildAutoContinueSuppressionPatch", () => {
	it("writes the user's switch as its own field, leaving the decision and count alone", () => {
		expect(buildAutoContinueSuppressionPatch(true)).toEqual({ autoContinueDisabled: true });
		expect(buildAutoContinueSuppressionPatch(false)).toEqual({ autoContinueDisabled: false });
	});
});

describe("buildAutoContinueDeliveryPatch", () => {
	function withDecision(): RuntimeTaskSessionSummary {
		return createSummary({
			lastAutoContinueDecision: {
				action: "continue",
				reason: "judged",
				source: "judge",
				at: 10,
				error: null,
			},
		});
	}

	it("marks the matching decision as delivered", () => {
		const patch = buildAutoContinueDeliveryPatch(withDecision(), { delivered: true, decisionAt: 10 });
		expect(patch.lastAutoContinueDecision).toMatchObject({ delivery: "sent", deliveryError: null });
	});

	it("marks a failed delivery with its error", () => {
		const patch = buildAutoContinueDeliveryPatch(withDecision(), {
			delivered: false,
			decisionAt: 10,
			error: "Task session is not running.",
		});
		expect(patch.lastAutoContinueDecision).toMatchObject({
			delivery: "failed",
			deliveryError: "Task session is not running.",
		});
	});

	it("ignores an ack for an older decision", () => {
		expect(buildAutoContinueDeliveryPatch(withDecision(), { delivered: true, decisionAt: 9 })).toEqual({});
	});

	it("does nothing when the task has no decision", () => {
		expect(buildAutoContinueDeliveryPatch(createSummary(), { delivered: true })).toEqual({});
	});
});
