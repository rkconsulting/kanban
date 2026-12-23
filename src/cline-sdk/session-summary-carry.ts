// Carries what the board already knows about a task across a rebuild of its session summary.
//
// A summary is rebuilt from `createDefaultSummary` whenever the session is replaced: an in-place
// resume after a restart, a cold start on the first send, restore from Done, `/clear`. Everything
// the agent reported at its last turn end is gone with it, so opening a card silently retired its
// git badge, its activity line and its warning until the agent happened to run again.
//
// The fields below are statements about the *task*, not about the run that just ended, so they
// survive the rebuild. Money is not among them: it is carried separately as `carriedCostUsd` by
// `task-spend-carry.ts`, so that nothing is ever counted twice. What *is* here is the guard's view
// of that money — how many spend steps were approved, and a question the user has not answered —
// because refusing to carry it would silently hand the task another step.
import type { RuntimeTaskSessionSummary } from "../core/api-contract";

/**
 * Summary fields that outlive a session replacement.
 *
 * Carrying the activity line and the warning is safe because the first turn of the new session
 * overwrites both (`markTaskSessionRunning`), so a carried value can never outlive its turn — it
 * only covers the gap where the card is opened but nothing is running yet, which is exactly the
 * window the board used to look blank in.
 */
export function resolveCarriedSummaryPatch(
	previousSummary: RuntimeTaskSessionSummary | null | undefined,
): Partial<RuntimeTaskSessionSummary> {
	if (!previousSummary) {
		return {};
	}
	return {
		latestHookActivity: previousSummary.latestHookActivity ?? null,
		warningMessage: previousSummary.warningMessage ?? null,
		reportedGitStatus: previousSummary.reportedGitStatus ?? null,
		reportedKanbanStatus: previousSummary.reportedKanbanStatus ?? null,
		lastAutoContinueDecision: previousSummary.lastAutoContinueDecision ?? null,
		// The user's own "don't nudge this card again". Restoring a card, rebinding a persisted
		// session or `/clear` must not quietly turn the loop back on.
		autoContinueDisabled: previousSummary.autoContinueDisabled ?? null,
		contextTokens: previousSummary.contextTokens ?? null,
		contextWindowTokens: previousSummary.contextWindowTokens ?? null,
		contextBudgetTokens: previousSummary.contextBudgetTokens ?? null,
		contextTokensAt: previousSummary.contextTokensAt ?? null,
		contextLimitHit: previousSummary.contextLimitHit ?? null,
		// Compaction statistics are the task's history, not the run's: reopening a card must not
		// make it look like nothing was ever compacted.
		lastCompaction: previousSummary.lastCompaction ?? null,
		outputRate: previousSummary.outputRate ?? null,

		lastLand: previousSummary.lastLand ?? null,
		lastAutoReview: previousSummary.lastAutoReview ?? null,
		latestTurnCheckpoint: previousSummary.latestTurnCheckpoint ?? null,
		previousTurnCheckpoint: previousSummary.previousTurnCheckpoint ?? null,
		// The task average is a statement about the whole task, like its spend, so a rebuilt summary
		// continues it instead of starting the readout over.
		outputRateAverage: previousSummary.outputRateAverage ?? null,
		// Agent time is the task's, not the session's: a rebuild must not reset hours already
		// worked. `turnStartedAt` is deliberately NOT carried — a replaced session has no turn.
		agentTimeMs: previousSummary.agentTimeMs ?? 0,
		timeReportFinalizedAt: previousSummary.timeReportFinalizedAt ?? null,
		// The approved spend step belongs to the task's spend, so it travels with it. An unanswered
		// guard question travels too: the turn is already stopped, and a rebuild must not look like
		// the user said yes.
		...(typeof previousSummary.spendGuardStep === "number" ? { spendGuardStep: previousSummary.spendGuardStep } : {}),
		pendingGuard: previousSummary.pendingGuard ?? null,
		// The conversation graph is the task's, not the session's: replacing the session (restore
		// from Done, a restart, opening another prong) must not silently collapse every fork the
		// user made back into one line.
		...(previousSummary.prongs ? { prongs: previousSummary.prongs.map((prong) => ({ ...prong })) } : {}),
		...(previousSummary.activeProngId !== undefined ? { activeProngId: previousSummary.activeProngId } : {}),
	};
}
