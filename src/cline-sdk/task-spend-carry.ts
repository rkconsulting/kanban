// Carries a task's already-incurred spend across a session replacement.
//
// Spend lives on the session summary, but the summary is rebuilt from scratch whenever the session
// is replaced: restore from Done, a runtime restart that rebinds the persisted SDK session, or
// `/clear`. The SDK's `usage` totals describe the run in the *current* runtime process, so a
// rebuilt summary starts at zero and a task that has already cost money suddenly looks free — the
// cost pill on the card disappears until the agent runs again and then only shows the new run.
//
// The earlier figure is therefore kept on the summary as `carriedCostUsd` instead of being folded
// into `usage`, so nothing is counted twice: the task total is carried + this run's `usage`.
import type { RuntimeTaskSessionSummary } from "../core/api-contract";
import type { ClinePersistedTaskSessionSnapshot } from "./cline-session-runtime";

/** Non-negative finite cost, or null when the value cannot be read as money. */
export function toKnownCostUsd(value: number | null | undefined): number | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
		return null;
	}
	return value;
}

/**
 * The SDK's own running total for a persisted session, written after every turn. It is the only
 * spend signal a cold start has when no Kanban summary is left in memory.
 */
export function readPersistedSessionCostUsd(
	snapshot: ClinePersistedTaskSessionSnapshot | null | undefined,
): number | null {
	return toKnownCostUsd(snapshot?.record.metadata?.totalCost);
}

/**
 * Summary patch that carries earlier spend into a freshly created summary.
 *
 * `previousSummary` is the Kanban summary being replaced (live in this runtime process);
 * `fallbackCostUsd` covers a cold start where the only record left is the persisted session.
 */
export function resolveCarriedSpendPatch(
	previousSummary: RuntimeTaskSessionSummary | null | undefined,
	fallbackCostUsd?: number | null,
): Partial<RuntimeTaskSessionSummary> {
	const carriedFromCarry = toKnownCostUsd(previousSummary?.carriedCostUsd);
	const carriedFromUsage = toKnownCostUsd(previousSummary?.usage?.totalCostUsd);
	let carriedCostUsd: number | null;
	if (carriedFromCarry === null && carriedFromUsage === null) {
		carriedCostUsd = toKnownCostUsd(fallbackCostUsd);
	} else {
		carriedCostUsd = (carriedFromCarry ?? 0) + (carriedFromUsage ?? 0);
	}
	const autoContinueCount = previousSummary?.autoContinueCount;
	return {
		carriedCostUsd,
		autoContinueCostUsd: toKnownCostUsd(previousSummary?.autoContinueCostUsd),
		...(typeof autoContinueCount === "number" && autoContinueCount > 0 ? { autoContinueCount } : {}),
	};
}
