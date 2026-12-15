// Tier-0 auto-continue heuristics.
//
// A finished turn is not proof of finished work: agents routinely stop mid-task because they
// ran out of turn, not because they ran out of work. Auto-continue nudges such a turn along,
// but only when every one of the following is true — anything unknown fails closed, because a
// wrongly-nudged agent burns tokens on a task that is already done.
//
// This module is intentionally pure (no session access, no LLM, no Kanban state) so the whole
// decision table is unit-testable. Phase C's `AutoContinueJudge` only supplies an optional
// second opinion for the cases the heuristics deliberately let through.

import type { RuntimeTaskSessionState, RuntimeTaskTurnCheckpoint } from "../core/api-contract";
import { detectDecisionRequest } from "./decision-request-detector";
import { GIT_STATUS_MARKER, KANBAN_STATUS_MARKER, parseTaskStatusMarker } from "./task-status-marker";

/** How many automatic nudges one task session may spend before it must wait for the user. */
export const DEFAULT_AUTO_CONTINUE_NUDGE_BUDGET = 3;

const AUTO_CONTINUE_SESSION_STATES: readonly RuntimeTaskSessionState[] = ["idle", "awaiting_review"];

/**
 * Where the session came from. Only `kanban` sessions are nudged: an `external` session is a
 * terminal the user drove by hand (or a hand-typed `kanban task start` outside the loop), and
 * typing into it would trample the user.
 */
export type AutoContinueProvenance = "kanban" | "external";

export type AutoContinueStopReason =
	| "disabled"
	| "disabled_by_user"
	| "cancelled"
	| "external_session"
	| "plan_mode"
	| "session_not_idle"
	| "missing_status"
	| "status_complete"
	| "status_blocked"
	| "awaiting_decision"
	| "stalled"
	| "budget_exhausted";

export type AutoContinueDecision =
	| { action: "stop"; reason: AutoContinueStopReason }
	| { action: "continue"; reason: "status_partial"; attempt: number; prompt: string };

export interface DecideAutoContinueInput {
	/** Feature flag. Auto-continue ships off and is opt-in per runtime config. */
	enabled: boolean;
	/**
	 * The user switched auto-continue off for **this task** from the composer's badge. A standing
	 * instruction, so it outranks every heuristic below — including the plan-mode and budget gates,
	 * which would otherwise be the reason recorded for the stop.
	 */
	userDisabled: boolean;
	provenance: AutoContinueProvenance;
	/** True when the user stopped the session or a newer turn superseded this one (epoch bump). */
	cancelled: boolean;
	/** Plan mode agents only produce plans, so nudging them would loop forever. */
	planMode: boolean;
	sessionState: RuntimeTaskSessionState;
	/** Final assistant message of the turn that just finished, when the runtime captured one. */
	finalMessage: string | null;
	latestTurnCheckpoint: RuntimeTaskTurnCheckpoint | null;
	previousTurnCheckpoint: RuntimeTaskTurnCheckpoint | null;
	/** Nudges already spent on this session. */
	nudgesUsed: number;
	nudgeBudget?: number;
}

/** A turn is stalled when it produced no new checkpoint: the same working tree as the turn before. */
function didTurnMakeProgress(input: DecideAutoContinueInput): boolean {
	// Trees, not commits: every checkpoint commit is rebuilt with the turn number and a fresh
	// committer time, so commit hashes always differ even when the working tree did not change.
	const latest = input.latestTurnCheckpoint?.tree ?? input.latestTurnCheckpoint?.commit ?? null;
	const previous = input.previousTurnCheckpoint?.tree ?? input.previousTurnCheckpoint?.commit ?? null;
	// Checkpoint capture is best effort. Without two checkpoints there is no stall signal, and
	// the marker stays the primary source of truth.
	if (!latest || !previous) {
		return true;
	}
	return latest !== previous;
}

export function renderAutoContinuePrompt(input: { attempt: number; nudgeBudget: number }): string {
	return [
		`Kanban auto-continue ${input.attempt}/${input.nudgeBudget}: your last message reported \`partial\`,`,
		"so this task is not finished and you are not waiting on the user.",
		"",
		"- Continue from exactly where you stopped.",
		"- Do not repeat finished work and do not re-plan from scratch.",
		`- If you actually need a decision or an answer from the user, stop and report ${KANBAN_STATUS_MARKER}: blocked instead.`,
		`- Close your message with \`${GIT_STATUS_MARKER}: <uncommitted|committed|pushed>\` and \`${KANBAN_STATUS_MARKER}: complete\` once nothing is left, otherwise report the next status honestly.`,
	].join("\n");
}

export function decideAutoContinue(input: DecideAutoContinueInput): AutoContinueDecision {
	if (!input.enabled) {
		return { action: "stop", reason: "disabled" };
	}
	if (input.userDisabled) {
		// The user's own "not this one" is the most specific instruction there is, so it stops here
		// and is the reason recorded — ahead of the plan-mode / budget gates it would otherwise hit.
		return { action: "stop", reason: "disabled_by_user" };
	}
	if (input.cancelled) {
		return { action: "stop", reason: "cancelled" };
	}
	if (input.provenance !== "kanban") {
		return { action: "stop", reason: "external_session" };
	}
	if (input.planMode) {
		return { action: "stop", reason: "plan_mode" };
	}
	if (!AUTO_CONTINUE_SESSION_STATES.includes(input.sessionState)) {
		return { action: "stop", reason: "session_not_idle" };
	}

	const status = parseTaskStatusMarker(input.finalMessage);
	if (status === "complete") {
		return { action: "stop", reason: "status_complete" };
	}
	if (status === "blocked") {
		return { action: "stop", reason: "status_blocked" };
	}
	if (status === null) {
		// No marker means the agent ignored the protocol; treat silence as "do not nudge".
		return { action: "stop", reason: "missing_status" };
	}

	// The agent reported `partial` but its message reads as a question to the user — a list of
	// questions, or a single either/or question. A turn that stopped for an answer is not one
	// Kanban may continue on the agent's behalf, so it stops here (the Jev judge is the wider net
	// for prose this conservative detector cannot read).
	if (detectDecisionRequest(input.finalMessage)) {
		return { action: "stop", reason: "awaiting_decision" };
	}

	if (!didTurnMakeProgress(input)) {
		return { action: "stop", reason: "stalled" };
	}

	const nudgeBudget = input.nudgeBudget ?? DEFAULT_AUTO_CONTINUE_NUDGE_BUDGET;
	if (input.nudgesUsed >= nudgeBudget) {
		return { action: "stop", reason: "budget_exhausted" };
	}

	const attempt = input.nudgesUsed + 1;
	return {
		action: "continue",
		reason: "status_partial",
		attempt,
		prompt: renderAutoContinuePrompt({ attempt, nudgeBudget }),
	};
}
