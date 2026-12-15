// Resolves the effective compaction config for a Cline session from Kanban's
// runtime config plus the model's catalog limits.
import type { RuntimeConfigState } from "../config/runtime-config";
import {
	buildKanbanCompactionConfig,
	type KanbanClineCompactionConfig,
	resolveContextWindowTokens,
	resolveEffectiveContextWindowTokens,
} from "./cline-compaction-settings";
import { resolveSdkModelLimits, type SdkModelLimits } from "./sdk-provider-boundary";

export type RuntimeCompactionSettings = Pick<
	RuntimeConfigState,
	"autoCompactEnabled" | "compactAggressiveness" | "contextWindowOverride" | "compactionStrategy"
>;

export interface ResolveKanbanCompactionConfigInput {
	runtimeConfig: RuntimeCompactionSettings;
	/** Null when the launch config has no model selected yet; resolves to no explicit window. */
	providerId: string | null;
	modelId: string | null;
}

export interface ResolvedKanbanCompactionConfig {
	/**
	 * Handed to the SDK session. Its `contextWindowTokens` is the *effective* budget — the model's
	 * window minus the output it reserves per request — so compaction fires while a real request can
	 * still fit.
	 */
	compaction: KanbanClineCompactionConfig;
	/** The model's real context window, which is what the board's meter shows. */
	contextWindowTokens: number | null;
	/**
	 * The prompt budget a request can actually fill (`contextWindowTokens` minus the reserved
	 * output). This is the number the meter divides by and the one Kanban's own pre-flight guard
	 * compares a *measured* prompt against.
	 */
	contextBudgetTokens: number | null;
}

// Catalog lookups touch provider defaults and can hit the network, so memoize successful
// resolutions for the lifetime of the process to keep the Cline task-start path cheap.
const resolvedLimitsByKey = new Map<string, SdkModelLimits>();

export async function resolveKanbanCompactionConfig(
	input: ResolveKanbanCompactionConfigInput,
): Promise<ResolvedKanbanCompactionConfig> {
	const limits = await resolveModelLimits(input.providerId, input.modelId);
	const contextWindowTokens = resolveContextWindowTokens(
		input.runtimeConfig.contextWindowOverride,
		limits.contextWindowTokens,
	);
	const resolvedCompaction = buildKanbanCompactionConfig({
		autoCompactEnabled: input.runtimeConfig.autoCompactEnabled,
		aggressiveness: input.runtimeConfig.compactAggressiveness,
		strategyOverride: input.runtimeConfig.compactionStrategy,
		contextWindowOverride: input.runtimeConfig.contextWindowOverride,
		resolvedContextWindow: limits.contextWindowTokens,
	});
	const compaction = applyOutputReservation(resolvedCompaction, contextWindowTokens, limits);
	return {
		compaction,
		contextWindowTokens,
		contextBudgetTokens: compaction.contextWindowTokens ?? contextWindowTokens,
	};
}

/**
 * Compaction targets the prompt budget a request can actually fill — the window minus the model's
 * reserved output — not the raw window the provider also charges the output against.
 */
function applyOutputReservation(
	compaction: KanbanClineCompactionConfig,
	contextWindowTokens: number | null,
	limits: SdkModelLimits,
): KanbanClineCompactionConfig {
	const effectiveWindow = resolveEffectiveContextWindowTokens(contextWindowTokens, limits.maxOutputTokens);
	if (effectiveWindow === null || effectiveWindow === contextWindowTokens) {
		return compaction;
	}
	return { ...compaction, contextWindowTokens: effectiveWindow };
}

async function resolveModelLimits(providerId: string | null, modelId: string | null): Promise<SdkModelLimits> {
	if (!providerId || !modelId) {
		return { contextWindowTokens: null, maxOutputTokens: null };
	}
	const cacheKey = `${providerId}:${modelId}`;
	const cached = resolvedLimitsByKey.get(cacheKey);
	if (cached) {
		return cached;
	}
	const resolved = await resolveSdkModelLimits(providerId, modelId).catch(() => null);
	if (resolved === null) {
		return { contextWindowTokens: null, maxOutputTokens: null };
	}
	resolvedLimitsByKey.set(cacheKey, resolved);
	return resolved;
}
