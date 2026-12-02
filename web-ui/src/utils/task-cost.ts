// Per-task cost tally.
//
// A task can spend money in more than one place: the agent session itself (reported by the
// provider through `usage.totalCostUsd`) and Kanban's own auxiliary calls — today the
// auto-continue judge, which reports its own `usage.cost`. A task total is the sum of whatever is
// known, and it stays `null` when nothing is known, so the UI never shows a confident `$0.00` for
// a task we simply have no price for (same rule as the session cost readout).

export interface TaskCostBreakdown {
	/** Agent session spend, as reported by the provider. */
	agentCostUsd: number | null;
	/** Kanban's own auxiliary spend for this task (auto-continue judgements). */
	auxiliaryCostUsd: number | null;
	/** Sum of the known parts, or null when neither part is known. */
	totalCostUsd: number | null;
}

function toKnownCost(value: number | null | undefined): number | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
		return null;
	}
	return value;
}

export function resolveTaskCost(input: {
	agentCostUsd?: number | null;
	auxiliaryCostUsd?: number | null;
}): TaskCostBreakdown {
	const agentCostUsd = toKnownCost(input.agentCostUsd);
	const auxiliaryCostUsd = toKnownCost(input.auxiliaryCostUsd);
	if (agentCostUsd === null && auxiliaryCostUsd === null) {
		return { agentCostUsd: null, auxiliaryCostUsd: null, totalCostUsd: null };
	}
	return {
		agentCostUsd,
		auxiliaryCostUsd,
		totalCostUsd: (agentCostUsd ?? 0) + (auxiliaryCostUsd ?? 0),
	};
}
