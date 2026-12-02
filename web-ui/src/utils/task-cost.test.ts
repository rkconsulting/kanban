import { describe, expect, it } from "vitest";

import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { resolveTaskCost, resolveTaskCostDisplay, resolveTaskCostFromSummary } from "@/utils/task-cost";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "idle",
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
		usage: null,
		carriedCostUsd: null,
		autoContinueCostUsd: null,
		...overrides,
	};
}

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

describe("resolveTaskCostFromSummary", () => {
	it("reads carried, session and auto-continue spend off one summary", () => {
		const summary = createSummary({
			usage: {
				inputTokens: 42_000,
				outputTokens: 3_500,
				cacheReadTokens: 0,
				cacheWriteTokens: 0,
				totalCostUsd: 0.42,
			},
			carriedCostUsd: 1.5,
			autoContinueCostUsd: 0.0021,
		});

		expect(resolveTaskCostFromSummary(summary)).toEqual({
			carriedCostUsd: 1.5,
			agentCostUsd: 0.42,
			auxiliaryCostUsd: 0.0021,
			totalCostUsd: 1.9221,
		});
	});

	it("treats a missing summary as an unpriced task", () => {
		expect(resolveTaskCostFromSummary(null).totalCostUsd).toBeNull();
		expect(resolveTaskCostFromSummary(undefined).totalCostUsd).toBeNull();
	});
});

describe("resolveTaskCostDisplay", () => {
	it("labels the total and breaks it down in the tooltip", () => {
		const display = resolveTaskCostDisplay(
			createSummary({
				usage: {
					inputTokens: 42_000,
					outputTokens: 3_500,
					cacheReadTokens: 12_000,
					cacheWriteTokens: 0,
					totalCostUsd: 0.42,
				},
				carriedCostUsd: 1.5,
				autoContinueCostUsd: 0.0021,
			}),
		);

		expect(display?.label).toBe("$1.92");
		expect(display?.tooltip).toBe(
			[
				"Task total: $1.92",
				"This session: $0.4200",
				"Earlier runs: $1.50",
				"Auto-continue: $0.0021",
				"Input: 42,000 tokens",
				"Output: 3,500 tokens",
				"Cache read: 12,000 tokens",
			].join("\n"),
		);
	});

	it("shows sub-cent spend instead of a free task", () => {
		const display = resolveTaskCostDisplay(
			createSummary({
				usage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 0.0002 },
			}),
		);

		expect(display?.label).toBe("<$0.01");
	});

	it("hides the readout when nothing is priced or the total is zero", () => {
		expect(resolveTaskCostDisplay(createSummary())).toBeNull();
		expect(
			resolveTaskCostDisplay(
				createSummary({
					usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: null },
				}),
			),
		).toBeNull();
		expect(
			resolveTaskCostDisplay(
				createSummary({
					usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 0 },
				}),
			),
		).toBeNull();
	});

	it("omits the parts a task does not have", () => {
		const display = resolveTaskCostDisplay(
			createSummary({
				usage: {
					inputTokens: 1_000,
					outputTokens: 100,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
					totalCostUsd: 0.42,
				},
			}),
		);

		expect(display?.tooltip).toBe(
			["Task total: $0.4200", "This session: $0.4200", "Input: 1,000 tokens", "Output: 100 tokens"].join("\n"),
		);
	});
});
