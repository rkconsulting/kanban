// Agent working time, settled at turn boundaries.
//
// `clearActiveTurnState` is NOT a turn boundary — the adapter also calls it when a session merely
// reports a status (attach/detach) or finishes a tool's content. Accruing time there would book
// minutes for a session that never ran a turn, so the timing helpers below are called from the
// branches that really end a turn, and from the user-attention park.
//
// A turn that sits on a user question is not agent work, so it is settled on the park and re-armed
// when the agent moves again. Every contribution is clamped: a machine that slept mid-turn must
// not turn into a day of billable agent time.
import type { RuntimeTaskSessionSummary } from "../core/api-contract";

/** Longer than any plausible single turn; a suspended machine is the only way to exceed it. */
export const MAX_TURN_CONTRIBUTION_MS = 6 * 60 * 60 * 1000;

function resolveElapsed(startedAt: number | null | undefined, at: number): number {
	if (typeof startedAt !== "number" || !Number.isFinite(startedAt)) {
		return 0;
	}
	return Math.max(0, Math.min(at - startedAt, MAX_TURN_CONTRIBUTION_MS));
}

/**
 * Books the elapsed time of a turn that is ending (or parking) and clears the marker. A summary
 * with no start is left alone, so a second turn-end report is a no-op rather than a second booking.
 */
export function settleTurnTimingPatch(
	summary: RuntimeTaskSessionSummary,
	at: number = Date.now(),
): Partial<RuntimeTaskSessionSummary> {
	const elapsed = resolveElapsed(summary.turnStartedAt, at);
	if (summary.turnStartedAt === null || summary.turnStartedAt === undefined) {
		return { turnStartedAt: null };
	}
	return {
		agentTimeMs: (summary.agentTimeMs ?? 0) + elapsed,
		turnStartedAt: null,
	};
}

/**
 * Arms the clock for a turn that is starting. A start already on the summary is settled first
 * (a steer keeps the same turn), so no segment of a live turn is lost or double-booked.
 */
export function beginTurnTimingPatch(
	summary: RuntimeTaskSessionSummary,
	at: number = Date.now(),
): Partial<RuntimeTaskSessionSummary> {
	const settled = settleTurnTimingPatch(summary, at);
	const elapsed = resolveElapsed(summary.turnStartedAt, at);
	return {
		...(elapsed > 0
			? { agentTimeMs: (summary.agentTimeMs ?? 0) + elapsed, turnStartedAt: at }
			: { ...settled, turnStartedAt: at }),
	};
}

/**
 * Settlement at a shutdown/restart boundary: the recorded time is `updatedAt`, not "now", because
 * the runtime was not running in between and must not bill the downtime.
 */
export function settleStaleTurnTimingPatch(summary: RuntimeTaskSessionSummary): Partial<RuntimeTaskSessionSummary> {
	if (summary.turnStartedAt === null || summary.turnStartedAt === undefined) {
		return {};
	}
	return settleTurnTimingPatch(summary, summary.updatedAt);
}
