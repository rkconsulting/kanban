// A task's total spend, in one place.
//
// The figure is made of three parts: money this task already spent before the session was replaced
// (`carriedCostUsd`), what the agent's own provider reported for the current session
// (`usage.totalCostUsd`) and Kanban's auxiliary calls for the task (today the auto-continue judge,
// `autoContinueCostUsd`).
//
// Two consumers read it: the cost pill in the web-ui (through `@runtime-task-spend`) and the turn
// guard in the runtime. A second, slightly different sum is exactly how a card and a composer end
// up quoting different numbers for one task, so there is only this one.
//
// A part that is `null` is "not priced", not zero: when nothing is known the total is `null` and the
// guard stays inert instead of inventing a `$0.00` that would look comfortable.
import type { RuntimeTaskSessionSummary } from "./api-contract";

function toKnownCostUsd(value: number | null | undefined): number | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
		return null;
	}
	return value;
}

/** The sum of the priced parts, or `null` when no part is priced. */
export function resolveTaskSpendTotalUsd(input: {
	carriedCostUsd?: number | null;
	agentCostUsd?: number | null;
	auxiliaryCostUsd?: number | null;
}): number | null {
	const carried = toKnownCostUsd(input.carriedCostUsd);
	const agent = toKnownCostUsd(input.agentCostUsd);
	const auxiliary = toKnownCostUsd(input.auxiliaryCostUsd);
	if (carried === null && agent === null && auxiliary === null) {
		return null;
	}
	return (carried ?? 0) + (agent ?? 0) + (auxiliary ?? 0);
}

/** The same total, read off a session summary. */
export function resolveTaskSpendUsd(summary: RuntimeTaskSessionSummary | null | undefined): number | null {
	return resolveTaskSpendTotalUsd({
		carriedCostUsd: summary?.carriedCostUsd ?? null,
		agentCostUsd: summary?.usage?.totalCostUsd ?? null,
		auxiliaryCostUsd: summary?.autoContinueCostUsd ?? null,
	});
}
