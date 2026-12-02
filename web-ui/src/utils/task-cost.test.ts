import { describe, expect, it } from "vitest";

import { resolveTaskCost } from "@/utils/task-cost";

describe("resolveTaskCost", () => {
	it("sums agent and auxiliary spend", () => {
		expect(resolveTaskCost({ agentCostUsd: 0.42, auxiliaryCostUsd: 0.0021 })).toEqual({
			agentCostUsd: 0.42,
			auxiliaryCostUsd: 0.0021,
			totalCostUsd: 0.4221,
		});
	});

	it("treats a missing part as zero when the other is known", () => {
		expect(resolveTaskCost({ agentCostUsd: 0.42 }).totalCostUsd).toBe(0.42);
		expect(resolveTaskCost({ auxiliaryCostUsd: 0.5 }).totalCostUsd).toBe(0.5);
	});

	it("stays null when nothing is priced", () => {
		expect(resolveTaskCost({}).totalCostUsd).toBeNull();
		expect(resolveTaskCost({ agentCostUsd: null, auxiliaryCostUsd: null }).totalCostUsd).toBeNull();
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
