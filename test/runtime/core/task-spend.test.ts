import { describe, expect, it } from "vitest";

import { resolveTaskSpendTotalUsd, resolveTaskSpendUsd } from "../../../src/core/task-spend";

describe("resolveTaskSpendTotalUsd", () => {
	it("sums the priced parts", () => {
		expect(
			resolveTaskSpendTotalUsd({ carriedCostUsd: 1.5, agentCostUsd: 0.42, auxiliaryCostUsd: 0.0021 }),
		).toBeCloseTo(1.9221, 6);
	});

	it("treats a missing part as zero when another is known", () => {
		expect(resolveTaskSpendTotalUsd({ agentCostUsd: 0.42 })).toBe(0.42);
		expect(resolveTaskSpendTotalUsd({ carriedCostUsd: 2 })).toBe(2);
	});

	it("stays null when nothing is priced, so a guard can never invent $0.00", () => {
		expect(resolveTaskSpendTotalUsd({})).toBeNull();
		expect(resolveTaskSpendTotalUsd({ carriedCostUsd: null, agentCostUsd: null, auxiliaryCostUsd: null })).toBeNull();
	});

	it("ignores non-finite and negative values", () => {
		expect(resolveTaskSpendTotalUsd({ agentCostUsd: Number.NaN, auxiliaryCostUsd: -1 })).toBeNull();
	});

	it("keeps a genuine zero from the provider distinct from unknown", () => {
		expect(resolveTaskSpendTotalUsd({ agentCostUsd: 0, auxiliaryCostUsd: 0.0021 })).toBeCloseTo(0.0021, 6);
	});
});

describe("resolveTaskSpendUsd", () => {
	it("reads the three parts off one summary", () => {
		const spend = resolveTaskSpendUsd({
			taskId: "task-1",
			state: "running",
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
			usage: {
				inputTokens: 10,
				outputTokens: 2,
				cacheReadTokens: 0,
				cacheWriteTokens: 0,
				totalCostUsd: 0.5,
			},
			carriedCostUsd: 1,
			autoContinueCostUsd: 0.25,
		});
		expect(spend).toBeCloseTo(1.75, 6);
	});

	it("treats a missing summary as unpriced", () => {
		expect(resolveTaskSpendUsd(null)).toBeNull();
		expect(resolveTaskSpendUsd(undefined)).toBeNull();
	});
});
