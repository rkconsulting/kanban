// Maps Kanban's single "aggressiveness" knob to the Cline SDK's compaction config.
// The SDK runs compaction before each turn: it estimates tokens, compares against
// the resolved context window, and compacts using the chosen strategy.
//
// Mirrors how Cline's own agent condenses context:
//  - "agentic": an LLM writes a summary of older history (Cline's auto-condense /
//    summarize_task path). Highest fidelity.
//  - "basic": programmatic truncation of old tool output/messages (Cline's
//    standard-truncation fallback). Cheapest.
import type { RuntimeCompactAggressiveness, RuntimeCompactionStrategy } from "../core/api-contract";

export type ClineCompactionStrategy = RuntimeCompactionStrategy;

/** Serializable subset of the SDK's CoreCompactionConfig (no custom compact fn). */
export interface KanbanClineCompactionConfig {
	enabled: boolean;
	strategy: ClineCompactionStrategy;
	thresholdRatio: number;
	preserveRecentTokens: number;
	contextWindowTokens?: number;
}

export interface CompactionAggressivenessPreset {
	thresholdRatio: number;
	preserveRecentTokens: number;
	strategy: ClineCompactionStrategy;
}

// "conservative" intentionally matches the SDK's own defaults
// (DEFAULT_THRESHOLD_RATIO = 0.95, DEFAULT_PRESERVE_RECENT_TOKENS = 20000) so choosing it
// means "behave exactly like stock Cline". The other presets trade extra model calls for
// headroom before a provider rejects the request.
export const COMPACTION_AGGRESSIVENESS_PRESETS: Record<RuntimeCompactAggressiveness, CompactionAggressivenessPreset> = {
	conservative: { thresholdRatio: 0.95, preserveRecentTokens: 20000, strategy: "basic" },
	balanced: { thresholdRatio: 0.85, preserveRecentTokens: 20000, strategy: "agentic" },
	aggressive: { thresholdRatio: 0.7, preserveRecentTokens: 12000, strategy: "agentic" },
};

export interface BuildKanbanCompactionConfigInput {
	autoCompactEnabled: boolean;
	aggressiveness: RuntimeCompactAggressiveness;
	strategyOverride: RuntimeCompactionStrategy | null;
	contextWindowOverride: number | null;
	resolvedContextWindow: number | null;
}

export function resolveContextWindowTokens(
	contextWindowOverride: number | null,
	resolvedContextWindow: number | null,
): number | null {
	const candidate = contextWindowOverride ?? resolvedContextWindow;
	if (typeof candidate === "number" && Number.isFinite(candidate) && candidate > 0) {
		return Math.floor(candidate);
	}
	return null;
}

/**
 * Floor for the derived prompt budget, as a fraction of the model's window.
 *
 * A catalog `maxTokens` is a *capability* figure — some models advertise 90 % of their window as
 * maximum output — not the reservation a request actually asks for. Subtracting it wholesale hands
 * compaction a budget no conversation could ever fit under (104 k of a 1 M window), which would
 * compact on every single turn. Keeping at least half the window as prompt budget is the honest
 * middle: still tighter than the raw window, never absurd.
 */
const MIN_PROMPT_BUDGET_FRACTION = 0.5;

/**
 * The prompt budget a request can actually fill: a provider counts the prompt **plus** the output it
 * reserves per call against the model's window. Comparing compaction against the raw window is what
 * left a 916 k-token prompt at 87 % of a 1 M window rejected with `context_length_exceeded`.
 */
export function resolveEffectiveContextWindowTokens(
	contextWindowTokens: number | null,
	maxOutputTokens: number | null,
): number | null {
	if (contextWindowTokens === null || maxOutputTokens === null || maxOutputTokens <= 0) {
		return contextWindowTokens;
	}
	const effective = contextWindowTokens - maxOutputTokens;
	const floor = Math.floor(contextWindowTokens * MIN_PROMPT_BUDGET_FRACTION);
	return effective >= floor ? effective : contextWindowTokens;
}

/**
 * The measured prompt size at which compaction should happen. Kanban's own guard uses this so it
 * answers to the number a provider actually reported instead of the SDK's `chars / 4` estimate.
 */
export function resolveCompactionTriggerTokens(
	promptBudgetTokens: number | null,
	thresholdRatio: number | null,
): number | null {
	if (promptBudgetTokens === null || thresholdRatio === null) {
		return null;
	}
	if (!Number.isFinite(promptBudgetTokens) || promptBudgetTokens <= 0) {
		return null;
	}
	if (!Number.isFinite(thresholdRatio) || thresholdRatio <= 0) {
		return null;
	}
	return Math.max(1, Math.floor(promptBudgetTokens * Math.min(1, thresholdRatio)));
}

export function buildKanbanCompactionConfig(input: BuildKanbanCompactionConfigInput): KanbanClineCompactionConfig {
	const preset = COMPACTION_AGGRESSIVENESS_PRESETS[input.aggressiveness];
	const contextWindowTokens = resolveContextWindowTokens(input.contextWindowOverride, input.resolvedContextWindow);
	return {
		enabled: input.autoCompactEnabled,
		strategy: input.strategyOverride ?? preset.strategy,
		thresholdRatio: preset.thresholdRatio,
		preserveRecentTokens: preset.preserveRecentTokens,
		...(contextWindowTokens !== null ? { contextWindowTokens } : {}),
	};
}
