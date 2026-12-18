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
	/**
	 * Kanban-only: how much of the trigger a compaction aims to keep (see
	 * `resolveCompactionTargetTokens`). It never reaches the SDK — `cline-session-runtime` strips it
	 * before handing the config over — because it describes Kanban's own reduction target.
	 */
	retentionRatio?: number;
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
	/** How much of the trigger a compaction aims to keep; null uses the default. */
	retentionRatio: number | null;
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
 *
 * `reservedOutputTokens` is the reservation, not the model's capability (see
 * `resolveOutputReservationTokens`): a catalog cap of 384 k against a 1 M window would otherwise
 * hand every conversation a 664 k budget, where a 700 k first turn looks impossible to a reader who
 * knows the model accepts it.
 */
export function resolveEffectiveContextWindowTokens(
	contextWindowTokens: number | null,
	reservedOutputTokens: number | null,
): number | null {
	if (contextWindowTokens === null || reservedOutputTokens === null || reservedOutputTokens <= 0) {
		return contextWindowTokens;
	}
	const effective = contextWindowTokens - reservedOutputTokens;
	const floor = Math.floor(contextWindowTokens * MIN_PROMPT_BUDGET_FRACTION);
	return effective >= floor ? effective : contextWindowTokens;
}

/** Output a single request may reserve against the window when the catalog figure is larger. */
export const DEFAULT_COMPACTION_OUTPUT_RESERVE_TOKENS = 32_000;

/** Share of the compaction trigger a compacted conversation aims to keep. */
export const DEFAULT_COMPACTION_RETENTION_RATIO = 0.8;

/**
 * How much output to reserve from the window, in tokens.
 *
 * The catalog's `maxTokens` is what the model *can* emit, not what a request asks for: some models
 * advertise most of their window as maximum output, and subtracting that wholesale gave a 1 M window
 * a 664 k prompt budget. A fixed ceiling keeps the budget honest while never exceeding what the
 * model could really reserve, and the provider's own rejection (`contextLimitHit`) remains the
 * ultimate truth when even that is optimistic.
 */
export function resolveOutputReservationTokens(
	maxOutputTokens: number | null,
	configuredReserveTokens: number | null,
): number | null {
	const configured =
		typeof configuredReserveTokens === "number" &&
		Number.isFinite(configuredReserveTokens) &&
		configuredReserveTokens > 0
			? Math.floor(configuredReserveTokens)
			: DEFAULT_COMPACTION_OUTPUT_RESERVE_TOKENS;
	if (typeof maxOutputTokens !== "number" || !Number.isFinite(maxOutputTokens) || maxOutputTokens <= 0) {
		return configured;
	}
	return Math.min(configured, Math.floor(maxOutputTokens));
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

/** The SDK's view of the config: Kanban-only fields never cross the boundary. */
export function toSdkCompactionConfig(
	config: KanbanClineCompactionConfig,
): Omit<KanbanClineCompactionConfig, "retentionRatio"> {
	const { retentionRatio: _kanbanOnlyRetentionRatio, ...sdkConfig } = config;
	return sdkConfig;
}

/** A retention ratio outside (0, 1) is not a share of anything, so it falls back to the default. */
export function normalizeCompactionRetentionRatio(value: number | null): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 && value < 1
		? value
		: DEFAULT_COMPACTION_RETENTION_RATIO;
}

export function buildKanbanCompactionConfig(input: BuildKanbanCompactionConfigInput): KanbanClineCompactionConfig {
	const preset = COMPACTION_AGGRESSIVENESS_PRESETS[input.aggressiveness];
	const contextWindowTokens = resolveContextWindowTokens(input.contextWindowOverride, input.resolvedContextWindow);
	return {
		enabled: input.autoCompactEnabled,
		strategy: input.strategyOverride ?? preset.strategy,
		thresholdRatio: preset.thresholdRatio,
		preserveRecentTokens: preset.preserveRecentTokens,
		retentionRatio: normalizeCompactionRetentionRatio(input.retentionRatio),
		...(contextWindowTokens !== null ? { contextWindowTokens } : {}),
	};
}
