// Agent working time: from the turn's first model request to the end of the turn.
//
// The clock is armed by the adapter's `iteration_start` (the request to the provider), not by the
// dispatch: a cold start, a worktree rebuild or a queue wait is not agent work.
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
 * Arms the clock for the model request a turn starts with.
 *
 * The clock covers "from the request to the provider until the turn ends", so it starts on the
 * turn's FIRST request and a later iteration of the same turn must not re-arm it: an armed
 * summary therefore yields an empty patch. A parked turn was already settled (the clock was
 * cleared), so the resume arms a fresh segment.
 */
export function armTurnTimingPatch(
	summary: RuntimeTaskSessionSummary,
	at: number = Date.now(),
): Partial<RuntimeTaskSessionSummary> {
	if (typeof summary.turnStartedAt === "number" && Number.isFinite(summary.turnStartedAt)) {
		return {};
	}
	return { turnStartedAt: at };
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
