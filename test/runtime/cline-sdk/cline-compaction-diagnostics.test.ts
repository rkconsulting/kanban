import { describe, expect, it } from "vitest";

import { describeCompactionConfig } from "../../../src/cline-sdk/cline-compaction-diagnostics";

describe("describeCompactionConfig", () => {
	it("answers whether the setting reached the session, and at what size it triggers", () => {
		const diagnostics = describeCompactionConfig(
			{
				enabled: true,
				strategy: "agentic",
				thresholdRatio: 0.85,
				preserveRecentTokens: 20_000,
				contextWindowTokens: 1_000_000,
			},
			999,
		);

		expect(diagnostics).toEqual({
			enabled: true,
			strategy: "agentic",
			thresholdRatio: 0.85,
			promptBudgetTokens: 1_000_000,
			triggerTokens: 850_000,
			retentionRatio: null,
			preserveRecentTokens: 20_000,
		});
	});

	it("reports a disabled config instead of looking like a silent trigger", () => {
		const diagnostics = describeCompactionConfig(
			{ enabled: false, strategy: "basic", thresholdRatio: 0.95, preserveRecentTokens: 20_000 },
			null,
		);

		expect(diagnostics.enabled).toBe(false);
		expect(diagnostics.promptBudgetTokens).toBeNull();
		expect(diagnostics.triggerTokens).toBeNull();
	});

	it("falls back to the resolved budget when the config carries no window", () => {
		const diagnostics = describeCompactionConfig(
			{ enabled: true, strategy: "basic", thresholdRatio: 0.85, preserveRecentTokens: 20_000 },
			200_000,
		);

		expect(diagnostics.promptBudgetTokens).toBe(200_000);
		expect(diagnostics.triggerTokens).toBe(170_000);
	});

	it("survives a session with no compaction config at all", () => {
		expect(describeCompactionConfig(undefined, null)).toEqual({
			enabled: false,
			strategy: "sdk-default",
			thresholdRatio: null,
			promptBudgetTokens: null,
			triggerTokens: null,
			retentionRatio: null,
			preserveRecentTokens: null,
		});
	});
});
