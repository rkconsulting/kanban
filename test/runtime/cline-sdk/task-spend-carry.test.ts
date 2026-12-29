import { describe, expect, it } from "vitest";
import type { ClinePersistedTaskSessionSnapshot } from "../../../src/cline-sdk/cline-session-runtime";
import {
	readPersistedSessionCostUsd,
	resolveCarriedSpendPatch,
	resolvePersistedSpendReconciliationPatch,
	resolveSummarySpendUsd,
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

	it("takes the persisted cost when the summary is behind it", () => {
		// The summary is a browser-persisted copy that a restart hydrates behind by whole turns; the
		// SDK's persisted total covers the whole conversation, so the cheaper figure is the wrong one.
		const patch = resolveCarriedSpendPatch(createSummary({ usage: createUsage(0.189611488) }), 1.2238464);

		expect(patch.carriedCostUsd).toBe(1.2238464);
	});

	it("keeps the summary when it is ahead of the persisted cost", () => {
		const patch = resolveCarriedSpendPatch(createSummary({ usage: createUsage(9) }), 0.2);

		expect(patch.carriedCostUsd).toBe(9);
	});

	it("compares the whole summary total, not just its run usage", () => {
		const patch = resolveCarriedSpendPatch(createSummary({ carriedCostUsd: 2, usage: createUsage(0.5) }), 2.4);

		expect(patch.carriedCostUsd).toBe(2.5);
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

describe("persisted spend reconciliation", () => {
	it("sums the summary's own carried and usage figures", () => {
		expect(resolveSummarySpendUsd(createSummary({ carriedCostUsd: 1.5, usage: createUsage(0.42) }))).toBeCloseTo(
			1.92,
			6,
		);
		expect(resolveSummarySpendUsd(createSummary({ usage: createUsage(null) }))).toBeNull();
	});

	it("raises a summary a stale restart hydrated, keeping the run's own usage", () => {
		// ffb74's real numbers: the card hydrated at $0.19 while the SDK recorded $1.4876.
		const summary = createSummary({ usage: createUsage(0.189611488) });
		const patch = resolvePersistedSpendReconciliationPatch(summary, 1.487633128);

		expect(patch.carriedCostUsd).toBeCloseTo(1.29802164, 6);
		expect(summary.usage?.totalCostUsd).toBe(0.189611488);
		expect(resolveSummarySpendUsd({ ...summary, ...patch })).toBeCloseTo(1.487633128, 6);
	});

	it("is idempotent: an already-correct summary is left alone", () => {
		const summary = createSummary({ carriedCostUsd: 1.29802164, usage: createUsage(0.189611488) });

		expect(resolvePersistedSpendReconciliationPatch(summary, 1.487633128)).toEqual({});
	});

	it("never lowers a summary that is ahead of the persisted total", () => {
		const summary = createSummary({ usage: createUsage(3) });

		expect(resolvePersistedSpendReconciliationPatch(summary, 1.5)).toEqual({});
	});

	it("does nothing without a summary or a priced session", () => {
		expect(resolvePersistedSpendReconciliationPatch(null, 1.5)).toEqual({});
		expect(resolvePersistedSpendReconciliationPatch(createSummary({ usage: createUsage(0.1) }), null)).toEqual({});
	});
});
