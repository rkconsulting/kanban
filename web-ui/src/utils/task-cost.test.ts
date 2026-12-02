import { describe, expect, it } from "vitest";

import { resolveTaskCost } from "@/utils/task-cost";

describe("resolveTaskCost", () => {
	it("sums carried, agent and auxiliary spend", () => {
		expect(resolveTaskCost({ carriedCostUsd: 1.5, agentCostUsd: 0.42, auxiliaryCostUsd: 0.0021 })).toEqual({
			carriedCostUsd: 1.5,
			agentCostUsd: 0.42,
			auxiliaryCostUsd: 0.0021,
			totalCostUsd: 1.9221,
		});
	});

	it("treats a missing part as zero when another is known", () => {
		expect(resolveTaskCost({ agentCostUsd: 0.42 }).totalCostUsd).toBe(0.42);
		expect(resolveTaskCost({ auxiliaryCostUsd: 0.5 }).totalCostUsd).toBe(0.5);
		expect(resolveTaskCost({ carriedCostUsd: 2 }).totalCostUsd).toBe(2);
	});

	it("keeps the task priced while the current run has no usage yet", () => {
		// A restored task starts a fresh session whose `usage` is still empty; the carried spend is
		// what keeps the card's cost readout visible instead of blank.
		const breakdown = resolveTaskCost({ carriedCostUsd: 1.5, agentCostUsd: null });
		expect(breakdown.totalCostUsd).toBe(1.5);
		expect(breakdown.agentCostUsd).toBeNull();
	});

	it("stays null when nothing is priced", () => {
		expect(resolveTaskCost({}).totalCostUsd).toBeNull();
		expect(
			resolveTaskCost({ carriedCostUsd: null, agentCostUsd: null, auxiliaryCostUsd: null }).totalCostUsd,
		).toBeNull();
	});

	it("ignores non-finite and negative values", () => {
		expect(resolveTaskCost({ agentCostUsd: Number.NaN, auxiliaryCostUsd: -1 }).totalCostUsd).toBeNull();
	});

	it("keeps a genuine zero from the provider distinct from unknown", () => {
		const breakdown = resolveTaskCost({ agentCostUsd: 0, auxiliaryCostUsd: 0.0021 });
		expect(breakdown.totalCostUsd).toBe(0.0021);
		expect(breakdown.agentCostUsd).toBe(0);
	});
});
