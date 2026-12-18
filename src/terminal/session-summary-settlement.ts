// A runtime restart is not a session death.
//
// After a restart nothing is running, so an active summary can no longer describe reality: a
// `running` turn was cut short and a `awaiting_review` session has no process left. Both are
// settled here instead of being reported as `interrupted`, because `interrupted` is the board's
// "the session is gone" signal and answers it by moving the card to Done. A card that merely
// survived a restart must keep its column, its worktree and its transcript.
//
// Shutdown (`TerminalSessionManager.settleSessionsForShutdown`) and startup recovery
// (`recoverRestartedWorkspaceSessions`, which covers a SIGKILL/crash) share this one rule so the
// two paths cannot disagree about what a restarted session looks like.
import { settleStaleTurnTimingPatch } from "../cline-sdk/cline-turn-timing";
import type { RuntimeTaskSessionSummary } from "../core/api-contract";

/** Shown once in the composer after a restart cut a turn short; cleared by the next dispatch. */
export const TASK_SESSION_RESTART_NOTE =
	"Kanban restarted while this task was running, so that turn was cut short. The task is still open — send a message to continue.";

/**
 * Settles one summary for a restarted runtime.
 *
 * Returns the same object when nothing changed, so callers can detect "no work" by identity.
 * `awaiting_review` keeps its state (that turn really did finish before the restart); only its
 * now-meaningless pid is cleared. Everything the summary accumulated — agent, cwd, usage/cost,
 * checkpoints, hook activity, the agent's own git/kanban claims — is preserved.
 */
export function settleRestartedSessionSummary(
	summary: RuntimeTaskSessionSummary,
	now: number = Date.now(),
): RuntimeTaskSessionSummary {
	// A turn that was open when the runtime died is settled at `updatedAt`, never at "now": the
	// machine was not working on this task in between, so the downtime is not agent time.
	const timing = settleStaleTurnTimingPatch(summary);
	const hasTiming = Object.keys(timing).length > 0;
	if (summary.state === "running") {
		return {
			...summary,
			...timing,
			state: "idle",
			pid: null,
			startedAt: null,
			reviewReason: null,
			warningMessage: TASK_SESSION_RESTART_NOTE,
			updatedAt: now,
		};
	}
	// A review entry is already settled once its pid is gone: the turn finished, and the card
	// belongs in Review exactly where it is. Returning the same object keeps a second pass (or a
	// second instance) from rewriting an unchanged record.
	if (summary.state === "awaiting_review" && summary.pid !== null) {
		return {
			...summary,
			...timing,
			pid: null,
			updatedAt: now,
		};
	}
	if (hasTiming) {
		return { ...summary, ...timing, updatedAt: now };
	}
	return summary;
}

/**
 * Settles a whole `sessions.json` record. Returns a new record only when something changed;
 * otherwise the input object is returned untouched so a caller can skip persisting it.
 */
export function settleRestartedSessionRecord(
	sessions: Record<string, RuntimeTaskSessionSummary>,
	now: number = Date.now(),
): { sessions: Record<string, RuntimeTaskSessionSummary>; changed: boolean } {
	let next: Record<string, RuntimeTaskSessionSummary> | null = null;
	for (const [taskId, summary] of Object.entries(sessions)) {
		const settled = settleRestartedSessionSummary(summary, now);
		if (settled === summary) {
			continue;
		}
		next = next ?? { ...sessions };
		next[taskId] = settled;
	}
	return next ? { sessions: next, changed: true } : { sessions, changed: false };
}
