// Which settled turns the runtime may still judge.
//
// A turn is **not** `state:updatedAt`. Recording a decision patches the summary, and every patch
// moves `updatedAt`, so a timestamp key re-opens the turn that was just judged and a recorded stop
// looks like a brand-new turn. A turn is instead the stretch between a `running` summary and the
// settled one that follows it: a settled summary is judged at most once, however many times it is
// patched afterwards, and the next judgement waits for the session to run again.
//
// This module is pure: no session access, no I/O, no decision logic.

import type { RuntimeTaskSessionState, RuntimeTaskSessionSummary } from "../core/api-contract";

/** Session states that mean "the agent finished a turn" rather than "is still working". */
const SETTLED_TURN_STATES: readonly RuntimeTaskSessionState[] = ["idle", "awaiting_review"];

/** The summary fields the trigger needs to identify a turn; a full summary satisfies it. */
export type AutoContinueTurnSummary = Pick<
	RuntimeTaskSessionSummary,
	"taskId" | "state" | "autoContinueDisabled" | "latestHookActivity"
>;

/**
 * A turn the user stopped — Pause (`cancelTaskTurn`), Stop, or a reply that interrupted it — settles
 * to `idle` with this activity stamped on it. Nudging it would undo a deliberate stop and restart
 * the turn the user just ended, so it is never judged.
 */
function isDeliberatelyStoppedTurn(summary: AutoContinueTurnSummary): boolean {
	return summary.latestHookActivity?.hookEventName === "turn_canceled";
}

/**
 * Markers that another runtime feature has already claimed this settled turn.
 *
 * The composer's queued turn (`queuedTurnAt`, `src/queued-turn/`) resumes the turn itself, and a
 * turn guard waiting for the user (`pendingGuard`, `src/turn-guard/`) must not be nudged past —
 * a nudge there would spend past a question nobody answered. The trigger only needs to know that
 * the turn is spoken for, never what the message or the question is.
 */
export function isAutoContinueTurnSpokenFor(summary: RuntimeTaskSessionSummary): boolean {
	return Boolean(summary.queuedTurnAt) || Boolean(summary.pendingGuard);
}

export interface AutoContinueTurnTracker {
	/**
	 * Note one summary of one task and answer whether its settled turn should be judged now.
	 *
	 * `true` exactly once per finished turn the runtime watched run: a turn that arrives already
	 * settled came from an earlier run (or from `sessions.json`) and is adopted instead, a turn the
	 * user switched off or another feature claimed is skipped, and repeated summaries of the same
	 * settled turn never ask twice.
	 */
	observe: (summary: AutoContinueTurnSummary, spokenFor: boolean) => boolean;
	clear: () => void;
}

export function createAutoContinueTurnTracker(): AutoContinueTurnTracker {
	/** Settled stretches already judged (or adopted), so a patched summary cannot re-open one. */
	const settledTaskIds = new Set<string>();
	/** Tasks this runtime run has seen mid-turn — the only turns it may nudge. */
	const runningTaskIds = new Set<string>();

	return {
		observe: (summary, spokenFor) => {
			if (!SETTLED_TURN_STATES.includes(summary.state)) {
				// A turn is under way again (a nudge, a user reply, a queued message): the next
				// settled summary is a new turn and may be judged on its own merits.
				runningTaskIds.add(summary.taskId);
				settledTaskIds.delete(summary.taskId);
				return false;
			}
			if (settledTaskIds.has(summary.taskId)) {
				// The same settled turn, re-emitted by a decision patch, a delivery ack, a land or a
				// review. Without this, recording a stop would look like a new finished turn.
				return false;
			}
			settledTaskIds.add(summary.taskId);
			if (!runningTaskIds.has(summary.taskId)) {
				// This turn arrived with the session rather than from work this run watched: an
				// earlier runtime handled it, or it predates the start. Adopt it, never nudge it.
				return false;
			}
			if (summary.autoContinueDisabled === true || spokenFor || isDeliberatelyStoppedTurn(summary)) {
				// The user's own "not this one", a queued message that resumes the turn, a guard
				// waiting for an answer, or a turn the user stopped. Each is a deliberate end, and
				// each applies from the next turn rather than to the turn just settled.
				return false;
			}
			return true;
		},
		clear: () => {
			settledTaskIds.clear();
			runningTaskIds.clear();
		},
	};
}
