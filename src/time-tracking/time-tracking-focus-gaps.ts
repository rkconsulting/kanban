// The inferred between-session user time: the gaps between a task's focus sessions.
//
// A focus session is measured (the transcript viewer was in front of the user). The gap between
// two of them is the "stepped into a terminal, rebuilt, tested" stretch, so it is inferred, never
// measured: deterministically bounded here, and optionally judged by Jev, which may only reject a
// gap inside the bounds — an out-of-bounds gap is never admitted.
import type { RuntimeTaskFocusGapVerdict, RuntimeTaskFocusSession } from "../core/api-contract";

/** A gap shorter than this is a glance away (a refill, a tab flick), not a work step. */
export const MIN_INFERRED_GAP_MS = 2 * 60 * 1000;
/** Longer than this is time away from the task, not part of it (same ceiling as a reading span). */
export const MAX_INFERRED_GAP_MS = 4 * 60 * 60 * 1000;

export interface FocusGap {
	/** `${fromSessionId}>${toSessionId}` — the key a judge verdict is stored under. */
	key: string;
	fromSessionId: string;
	toSessionId: string;
	ms: number;
}

export function focusGapKey(fromSessionId: string, toSessionId: string): string {
	return `${fromSessionId}>${toSessionId}`;
}

/**
 * Every in-bounds gap between consecutive focus sessions, oldest first. Sessions are sorted by
 * their start, so a stored list that arrived out of order still yields the real gaps.
 */
export function resolveFocusGaps(sessions: readonly RuntimeTaskFocusSession[]): FocusGap[] {
	const ordered = sessions
		.filter((session) => Number.isFinite(session.startedAt) && Number.isFinite(session.endedAt))
		.slice()
		.sort((left, right) => left.startedAt - right.startedAt);
	const gaps: FocusGap[] = [];
	for (let index = 0; index < ordered.length - 1; index += 1) {
		const from = ordered[index];
		const to = ordered[index + 1];
		if (!from || !to) {
			continue;
		}
		const ms = to.startedAt - from.endedAt;
		if (ms < MIN_INFERRED_GAP_MS || ms > MAX_INFERRED_GAP_MS) {
			continue;
		}
		gaps.push({ key: focusGapKey(from.id, to.id), fromSessionId: from.id, toSessionId: to.id, ms });
	}
	return gaps;
}

/**
 * The total the inference counts: every in-bounds gap except the ones the judge rejected. A gap
 * the judge has not seen yet is counted — the bounds already decided it is plausible work — and
 * the judge's only power is to take it back.
 */
export function sumInferredGaps(
	gaps: readonly FocusGap[],
	verdicts: readonly RuntimeTaskFocusGapVerdict[],
): { totalMs: number; count: number } {
	const rejected = new Set(verdicts.filter((verdict) => !verdict.accepted).map((verdict) => verdict.key));
	let totalMs = 0;
	let count = 0;
	for (const gap of gaps) {
		if (rejected.has(gap.key)) {
			continue;
		}
		totalMs += gap.ms;
		count += 1;
	}
	return { totalMs, count };
}
