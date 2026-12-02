import { describe, expect, it } from "vitest";
import type { ClinePersistedTaskSessionSnapshot } from "../../../src/cline-sdk/cline-session-runtime";
import {
	readPersistedSessionCostUsd,
	resolveCarriedSpendPatch,
	toKnownCostUsd,
} from "../../../src/cline-sdk/task-spend-carry";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "awaiting_review",
		mode: "act",
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: 1,
		lastOutputAt: 1,
		reviewReason: "attention",
		exitCode: null,
		lastHookAt: 1,
		latestHookActivity: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
		...overrides,
	};
}

function createUsage(totalCostUsd: number | null): NonNullable<RuntimeTaskSessionSummary["usage"]> {
	return {
		inputTokens: 1_000,
		outputTokens: 100,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		totalCostUsd,
	};
}

describe("task spend carry", () => {
	it("carries the replaced run's session cost into the new summary", () => {
		const patch = resolveCarriedSpendPatch(createSummary({ usage: createUsage(1.25) }));

		expect(patch.carriedCostUsd).toBe(1.25);
	});

	it("adds the existing carry to the run that is being replaced", () => {
		const patch = resolveCarriedSpendPatch(createSummary({ carriedCostUsd: 2, usage: createUsage(0.5) }));

		expect(patch.carriedCostUsd).toBe(2.5);
	});

	it("keeps the auto-continue counters instead of resetting them", () => {
		const patch = resolveCarriedSpendPatch(createSummary({ autoContinueCount: 3, autoContinueCostUsd: 0.004 }));

		expect(patch.autoContinueCount).toBe(3);
		expect(patch.autoContinueCostUsd).toBe(0.004);
	});

	it("omits the nudge count when the task was never nudged", () => {
		const patch = resolveCarriedSpendPatch(createSummary({ autoContinueCount: 0 }));

		expect(patch).not.toHaveProperty("autoContinueCount");
	});

	it("falls back to the persisted session cost on a cold start", () => {
		const patch = resolveCarriedSpendPatch(null, 3.75);

		expect(patch.carriedCostUsd).toBe(3.75);
	});

	it("prefers a live summary over the persisted cost", () => {
		const patch = resolveCarriedSpendPatch(createSummary({ usage: createUsage(0.2) }), 9);

		expect(patch.carriedCostUsd).toBe(0.2);
	});

	it("stays null when the task was never priced", () => {
		const patch = resolveCarriedSpendPatch(createSummary({ usage: createUsage(null) }));

		expect(patch.carriedCostUsd).toBeNull();
		expect(patch.autoContinueCostUsd).toBeNull();
	});

	it("reads the SDK's persisted session cost", () => {
		const snapshot = {
			record: { metadata: { totalCost: 4.2 } },
			messages: [],
		} as unknown as ClinePersistedTaskSessionSnapshot;

		expect(readPersistedSessionCostUsd(snapshot)).toBe(4.2);
		expect(readPersistedSessionCostUsd(null)).toBeNull();
	});

	it("rejects values that cannot be money", () => {
		expect(toKnownCostUsd(Number.NaN)).toBeNull();
		expect(toKnownCostUsd(Number.POSITIVE_INFINITY)).toBeNull();
		expect(toKnownCostUsd(-1)).toBeNull();
		expect(toKnownCostUsd(undefined)).toBeNull();
		expect(toKnownCostUsd(0)).toBe(0);
	});
});
