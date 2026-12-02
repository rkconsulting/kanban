// Resolves the effective compaction config for a Cline session from Kanban's
// runtime config plus the model's catalog context window.
import type { RuntimeConfigState } from "../config/runtime-config";
import { buildKanbanCompactionConfig, type KanbanClineCompactionConfig } from "./cline-compaction-settings";
import { resolveSdkModelContextWindow } from "./sdk-provider-boundary";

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

// Catalog lookups touch provider defaults and can hit the network, so memoize successful
// resolutions for the lifetime of the process to keep the Cline task-start path cheap.
const resolvedContextWindowByKey = new Map<string, number>();

export async function resolveKanbanCompactionConfig(
	input: ResolveKanbanCompactionConfigInput,
): Promise<KanbanClineCompactionConfig> {
	const resolvedContextWindow = await resolveContextWindow(input.providerId, input.modelId);
	return buildKanbanCompactionConfig({
		autoCompactEnabled: input.runtimeConfig.autoCompactEnabled,
		aggressiveness: input.runtimeConfig.compactAggressiveness,
		strategyOverride: input.runtimeConfig.compactionStrategy,
		contextWindowOverride: input.runtimeConfig.contextWindowOverride,
		resolvedContextWindow,
	});
}

async function resolveContextWindow(providerId: string | null, modelId: string | null): Promise<number | null> {
	if (!providerId || !modelId) {
		return null;
	}
	const cacheKey = `${providerId}:${modelId}`;
	const cached = resolvedContextWindowByKey.get(cacheKey);
	if (cached !== undefined) {
		return cached;
	}
	const resolved = await resolveSdkModelContextWindow(providerId, modelId).catch(() => null);
	if (resolved !== null) {
		resolvedContextWindowByKey.set(cacheKey, resolved);
	}
	return resolved;
}
