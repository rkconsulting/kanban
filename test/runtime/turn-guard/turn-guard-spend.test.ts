import { describe, expect, it } from "vitest";

import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import { DEFAULT_TURN_GUARD_SETTINGS, type TurnGuardSettings } from "../../../src/turn-guard/turn-guard-settings";
import {
	nextSpendGuardStep,
	resolveSpendGuardCheck,
	resolveSpendGuardStep,
} from "../../../src/turn-guard/turn-guard-spend";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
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
		...overrides,
	};
}

function settings(overrides: Partial<TurnGuardSettings> = {}): TurnGuardSettings {
	return { ...DEFAULT_TURN_GUARD_SETTINGS, ...overrides };
}

describe("resolveSpendGuardStep", () => {
	it("defaults to the first step and ignores a bogus stored value", () => {
		expect(resolveSpendGuardStep(createSummary())).toBe(1);
		expect(resolveSpendGuardStep(createSummary({ spendGuardStep: 0 }))).toBe(1);
		expect(resolveSpendGuardStep(null)).toBe(1);
	});
});

describe("nextSpendGuardStep", () => {
	it("grants the next multiple above the measured spend", () => {
		expect(nextSpendGuardStep(4.5, 4)).toBe(2);
		expect(nextSpendGuardStep(8, 4)).toBe(3);
		// A single request that jumped two steps is approved in one go: there is nothing to ask
		// twice about money that was already spent.
		expect(nextSpendGuardStep(11, 4)).toBe(3);
	});
});

describe("resolveSpendGuardCheck", () => {
	it("trips at the allowance, not a cent before", () => {
		const atLimit = resolveSpendGuardCheck({
			summary: createSummary({
				usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 4 },
			}),
			settings: settings({ spendEveryUsd: 4 }),
		});
		expect(atLimit).toEqual({ limitUsd: 4, spentUsd: 4, blocked: true });

		const below = resolveSpendGuardCheck({
			summary: createSummary({
				usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 3.99 },
			}),
			settings: settings({ spendEveryUsd: 4 }),
		});
		expect(below?.blocked).toBe(false);
	});

	it("repeats at every step", () => {
		const summary = createSummary({
			spendGuardStep: 2,
			usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 8.1 },
		});
		expect(resolveSpendGuardCheck({ summary, settings: settings({ spendEveryUsd: 4 }) })).toEqual({
			limitUsd: 8,
			spentUsd: 8.1,
			blocked: true,
		});
	});

	it("counts carried and auxiliary spend, because the pill does", () => {
		const summary = createSummary({ carriedCostUsd: 3, autoContinueCostUsd: 1.2 });
		expect(resolveSpendGuardCheck({ summary, settings: settings({ spendEveryUsd: 4 }) })?.blocked).toBe(true);
	});

	it("never trips on unpriced spend", () => {
		expect(resolveSpendGuardCheck({ summary: createSummary(), settings: settings() })).toBeNull();
	});

	it("never trips when the trigger is off or the step is unusable", () => {
		const summary = createSummary({
			usage: { inputTokens: 1, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 100 },
		});
		expect(resolveSpendGuardCheck({ summary, settings: settings({ spendGuardEnabled: false }) })).toBeNull();
		expect(resolveSpendGuardCheck({ summary, settings: settings({ spendEveryUsd: 0 }) })).toBeNull();
	});
});
