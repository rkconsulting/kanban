// Carries a task's already-incurred spend across a session replacement.
//
// Spend lives on the session summary, but the summary is rebuilt from scratch whenever the session
// is replaced: restore from Done, a runtime restart that rebinds the persisted SDK session, or
// `/clear`. The SDK's `usage` events only describe the run they came from, so a rebuilt summary
// starts at zero and a task that has already cost money suddenly looks free — the cost pill on the
// card disappears until the agent runs again and then only shows the new run.
//
// The earlier figure is therefore kept on the summary as `carriedCostUsd` instead of being folded
// into `usage`, so nothing is counted twice: the task total is carried + this run's `usage`.
//
// The summary is *not* the durable record. `sessions.json` is written from the browser's copy of
// the board, so a turn that ends while the browser is closed never reaches it, and a restart
// hydrates a copy that is behind by whole turns. The SDK's persisted session is what survives that:
// its `metadata.totalCost` covers the whole conversation (a resumed session seeds itself from the
// resumed messages' own costs), so the cheaper figure can never be the right one — the carry takes
// the larger of the two.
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

/** What a summary already accounts for: the carried spend plus the current run's own usage. */
export function resolveSummarySpendUsd(summary: RuntimeTaskSessionSummary | null | undefined): number | null {
	const carried = toKnownCostUsd(summary?.carriedCostUsd);
	const usage = toKnownCostUsd(summary?.usage?.totalCostUsd);
	if (carried === null && usage === null) {
		return null;
	}
	return (carried ?? 0) + (usage ?? 0);
}

/** The larger of two figures that may each be unknown. */
function maxKnownCostUsd(left: number | null, right: number | null): number | null {
	if (left === null) {
		return right;
	}
	if (right === null) {
		return left;
	}
	return Math.max(left, right);
}

/**
 * Summary patch that carries earlier spend into a freshly created summary.
 *
 * `previousSummary` is the Kanban summary being replaced (live in this runtime process);
 * `fallbackCostUsd` is the spend the SDK recorded for the persisted session. Neither one is
 * authoritative on its own — the summary is a browser-persisted copy that a restart can hydrate
 * behind by whole turns, and the persisted session does not know what Kanban spent on the task — so
 * the carry keeps the larger figure. It is a carry in both directions, never a sum: the two describe
 * the same money.
 */
export function resolveCarriedSpendPatch(
	previousSummary: RuntimeTaskSessionSummary | null | undefined,
	fallbackCostUsd?: number | null,
): Partial<RuntimeTaskSessionSummary> {
	const carriedCostUsd = maxKnownCostUsd(resolveSummarySpendUsd(previousSummary), toKnownCostUsd(fallbackCostUsd));
	const autoContinueCount = previousSummary?.autoContinueCount;
	return {
		carriedCostUsd,
		autoContinueCostUsd: toKnownCostUsd(previousSummary?.autoContinueCostUsd),
		...(typeof autoContinueCount === "number" && autoContinueCount > 0 ? { autoContinueCount } : {}),
	};
}

/**
 * Patch that raises an existing summary to the SDK's persisted session total, without touching what
 * the current run has reported.
 *
 * A summary hydrated from a stale `sessions.json` is simply behind; the current run's `usage` is
 * still correct for what that run reported, so the difference goes into the carried part and the
 * total (carried + usage) lands exactly on the persisted figure. Returns an empty patch when the
 * summary already accounts for at least that much, which is what makes the repair idempotent.
 */
export function resolvePersistedSpendReconciliationPatch(
	summary: RuntimeTaskSessionSummary | null | undefined,
	persistedCostUsd: number | null | undefined,
): Partial<RuntimeTaskSessionSummary> {
	const persisted = toKnownCostUsd(persistedCostUsd);
	if (!summary || persisted === null) {
		return {};
	}
	const accounted = resolveSummarySpendUsd(summary);
	if (accounted !== null && accounted >= persisted) {
		return {};
	}
	return {
		carriedCostUsd: persisted - (toKnownCostUsd(summary.usage?.totalCostUsd) ?? 0),
	};
}
