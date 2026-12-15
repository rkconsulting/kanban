import { describe, expect, it } from "vitest";
import {
	buildKanbanCompactionConfig,
	COMPACTION_AGGRESSIVENESS_PRESETS,
	resolveCompactionTriggerTokens,
	resolveContextWindowTokens,
	resolveEffectiveContextWindowTokens,
} from "../../../src/cline-sdk/cline-compaction-settings";

function buildConfig(
	overrides: Partial<Parameters<typeof buildKanbanCompactionConfig>[0]> = {},
): ReturnType<typeof buildKanbanCompactionConfig> {
	return buildKanbanCompactionConfig({
		autoCompactEnabled: true,
		aggressiveness: "balanced",
		strategyOverride: null,
		contextWindowOverride: null,
		resolvedContextWindow: null,
		...overrides,
	});
}

describe("resolveContextWindowTokens", () => {
	it("prefers the explicit override over the resolved window", () => {
		expect(resolveContextWindowTokens(64_000, 200_000)).toBe(64_000);
	});

	it("falls back to the resolved window when no override is set", () => {
		expect(resolveContextWindowTokens(null, 200_000)).toBe(200_000);
	});

	it("returns null when neither value is usable", () => {
		expect(resolveContextWindowTokens(null, null)).toBeNull();
		expect(resolveContextWindowTokens(0, 0)).toBeNull();
		expect(resolveContextWindowTokens(-1, Number.NaN)).toBeNull();
	});

	it("floors fractional token counts", () => {
		expect(resolveContextWindowTokens(1024.7, null)).toBe(1024);
	});
});

describe("buildKanbanCompactionConfig", () => {
	it("maps the balanced preset to an agentic summarizer strategy", () => {
		const config = buildConfig();

		expect(config.enabled).toBe(true);
		expect(config.strategy).toBe("agentic");
		expect(config.thresholdRatio).toBe(COMPACTION_AGGRESSIVENESS_PRESETS.balanced.thresholdRatio);
		expect(config.preserveRecentTokens).toBe(COMPACTION_AGGRESSIVENESS_PRESETS.balanced.preserveRecentTokens);
	});

	it("keeps the conservative preset aligned with the Cline SDK defaults", () => {
		// The SDK ships DEFAULT_THRESHOLD_RATIO = 0.95 and DEFAULT_PRESERVE_RECENT_TOKENS = 20000.
		expect(COMPACTION_AGGRESSIVENESS_PRESETS.conservative.thresholdRatio).toBe(0.95);
		expect(COMPACTION_AGGRESSIVENESS_PRESETS.conservative.preserveRecentTokens).toBe(20_000);
	});

	it("compacts earlier as aggressiveness increases", () => {
		const conservative = buildConfig({ aggressiveness: "conservative" });
		const balanced = buildConfig({ aggressiveness: "balanced" });
		const aggressive = buildConfig({ aggressiveness: "aggressive" });

		expect(conservative.thresholdRatio).toBeGreaterThan(balanced.thresholdRatio);
		expect(balanced.thresholdRatio).toBeGreaterThan(aggressive.thresholdRatio);
		expect(conservative.preserveRecentTokens).toBeGreaterThanOrEqual(aggressive.preserveRecentTokens);
	});

	it("honors an explicit strategy override", () => {
		const config = buildConfig({ aggressiveness: "aggressive", strategyOverride: "basic" });

		expect(config.strategy).toBe("basic");
		// The threshold still comes from the aggressiveness preset.
		expect(config.thresholdRatio).toBe(COMPACTION_AGGRESSIVENESS_PRESETS.aggressive.thresholdRatio);
	});

	it("carries a resolved context window so the SDK does not fall back to 200k", () => {
		const config = buildConfig({ resolvedContextWindow: 128_000 });

		expect(config.contextWindowTokens).toBe(128_000);
	});

	it("prefers the context window override over the catalog value", () => {
		const config = buildConfig({ contextWindowOverride: 32_000, resolvedContextWindow: 128_000 });

		expect(config.contextWindowTokens).toBe(32_000);
	});

	it("omits contextWindowTokens when no window is known", () => {
		const config = buildConfig();

		expect(config).not.toHaveProperty("contextWindowTokens");
	});

	it("respects auto-compact being disabled", () => {
		expect(buildConfig({ autoCompactEnabled: false }).enabled).toBe(false);
	});
});

describe("resolveEffectiveContextWindowTokens", () => {
	it("reserves the model's output cap from the prompt budget", () => {
		expect(resolveEffectiveContextWindowTokens(1_048_576, 65_536)).toBe(983_040);
	});

	it("leaves the window alone when no output cap is known", () => {
		expect(resolveEffectiveContextWindowTokens(200_000, null)).toBe(200_000);
	});

	it("keeps the window when the reservation would consume all of it", () => {
		expect(resolveEffectiveContextWindowTokens(8_000, 8_000)).toBe(8_000);
		expect(resolveEffectiveContextWindowTokens(8_000, 16_000)).toBe(8_000);
	});

	it("passes an unknown window through", () => {
		expect(resolveEffectiveContextWindowTokens(null, 4_096)).toBeNull();
	});

	it("keeps a capability-sized output cap from collapsing the prompt budget", () => {
		// Some catalogs advertise ~90 % of the window as maximum output. Subtracting that wholesale
		// would hand compaction 104 k of a 1 M window and compact on every single turn.
		const budget = resolveEffectiveContextWindowTokens(1_048_576, 943_718);

		expect(budget).toBe(1_048_576);
	});

	it("still reserves a real output cap that leaves more than half the window", () => {
		expect(resolveEffectiveContextWindowTokens(200_000, 64_000)).toBe(136_000);
	});
});

describe("resolveCompactionTriggerTokens", () => {
	it("applies the ratio to the prompt budget, not to the raw window", () => {
		expect(resolveCompactionTriggerTokens(983_040, 0.85)).toBe(835_584);
	});

	it("returns null when either input is unusable", () => {
		expect(resolveCompactionTriggerTokens(null, 0.85)).toBeNull();
		expect(resolveCompactionTriggerTokens(1_000, null)).toBeNull();
		expect(resolveCompactionTriggerTokens(0, 0.85)).toBeNull();
		expect(resolveCompactionTriggerTokens(1_000, 0)).toBeNull();
	});

	it("never triggers above the budget itself", () => {
		expect(resolveCompactionTriggerTokens(1_000, 1.7)).toBe(1_000);
	});
});
