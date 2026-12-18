// One line per session that answers "did my compaction setting reach the SDK, and at what size?".
//
// Compaction happens inside the SDK's pre-turn hook, which logs nothing when it decides *not* to
// compact. Without this line "compaction never fired" is unanswerable from `kanban.log`: you cannot
// tell a disabled config from a trigger that the estimate never reached.
import type { KanbanClineCompactionConfig } from "./cline-compaction-settings";
import { resolveCompactionTriggerTokens } from "./cline-compaction-settings";

export interface CompactionDiagnostics {
	enabled: boolean;
	strategy: string;
	thresholdRatio: number | null;
	promptBudgetTokens: number | null;
	triggerTokens: number | null;
	/** Share of the trigger a compaction aims to keep (Kanban's own reduction target). */
	retentionRatio: number | null;
	preserveRecentTokens: number | null;
}

export function describeCompactionConfig(
	config: KanbanClineCompactionConfig | null | undefined,
	promptBudgetTokens: number | null,
): CompactionDiagnostics {
	const budget = config?.contextWindowTokens ?? promptBudgetTokens;
	const thresholdRatio = typeof config?.thresholdRatio === "number" ? config.thresholdRatio : null;
	const triggerTokens = resolveCompactionTriggerTokens(budget ?? null, thresholdRatio);
	return {
		enabled: config?.enabled === true,
		strategy: config?.strategy ?? "sdk-default",
		thresholdRatio,
		promptBudgetTokens: budget ?? null,
		triggerTokens,
		retentionRatio: typeof config?.retentionRatio === "number" ? config.retentionRatio : null,
		preserveRecentTokens: typeof config?.preserveRecentTokens === "number" ? config.preserveRecentTokens : null,
	};
}
