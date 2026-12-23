// Nudges an agent that stopped mid-task instead of finishing.
//
// Mirrors `use-review-auto-actions.ts`: a `useEffect` over board + session state, a ref-keyed
// dedupe so each finished turn is evaluated once, and a callback for the actual send. The decision
// itself is made runtime-side (`evaluateAutoContinue`) because tier 1 needs the OpenRouter key,
// which must never reach the browser.
//
// Nothing here retries or loops on its own: tier 0 already fails closed, and the runtime caps a
// task at `nudgeBudget` nudges.

import { useCallback, useEffect, useRef } from "react";

import { findCardSelection } from "@/state/board-state";
import type { BoardColumnId, BoardData } from "@/types";

/** Session states that mean "the agent finished a turn" rather than "is still working". */
const FINISHED_TURN_STATES: readonly string[] = ["idle", "awaiting_review"];

/**
 * Columns a finished turn may be nudged from. `review` is included deliberately: a native Cline
 * turn ends in `awaiting_review`, and `useBoardInteractions` moves a card in `in_progress` to
 * `review` on exactly that state — so requiring `in_progress` meant a task could only ever be
 * nudged on its very first finished turn, and every later "partial" turn was silently dropped.
 * A nudge restarts the turn, which moves the card back to `in_progress` by the same effect.
 */
const AUTO_CONTINUE_COLUMNS: readonly BoardColumnId[] = ["in_progress", "review"];

export interface AutoContinueSessionLike {
	state: string;
	updatedAt: number;
	latestHookActivity?: { finalMessage?: string | null } | null;
	/** Live session mode. `plan` means the agent only produces plans, so nudging would loop. */
	mode?: string | null;
	/** The turn that just finished was the plan-only launch turn (see the runtime summary). */
	planOnlyTurn?: boolean;
	/** Nudges the runtime has already recorded for this task. */
	autoContinueCount?: number;
	/** The user switched nudges off for this task from the composer's badge. */
	autoContinueDisabled?: boolean | null;
	/**
	 * The composer's queued turn is armed: the runtime sends that message at this very boundary, so
	 * a nudge would race it. Set by the runtime, read from the summary like every other marker.
	 */
	queuedTurnAt?: number | null;
	/** Last decision the runtime recorded, so a non-nudge can say why. */
	lastAutoContinueDecision?: { action: string; reason: string } | null;
	/**
	 * A turn guard is waiting for the user. A nudge spends money nobody approved, so the loop skips
	 * such a task entirely — and silently: this is a clean stop, not a failed nudge, so no badge.
	 */
	pendingGuard?: unknown | null;
}

export interface AutoContinueDecision {
	action: "continue" | "stop";
	prompt: string | null;
	attempt: number | null;
	costUsd: number | null;
	reason: string;
	/** `at` of the decision the runtime recorded, used to acknowledge its delivery. */
	decisionAt: number | null;
}

export interface UseAutoContinueOptions {
	board: BoardData;
	/** Live session summaries, keyed by task id (App's `sessions`). */
	sessions: Record<string, AutoContinueSessionLike | undefined>;
	/** Runtime setting; when false no decision is requested at all. */
	enabled: boolean;
	evaluate: (request: {
		taskId: string;
		taskTitle: string;
		taskPrompt: string;
		finalMessage: string | null;
		nudgesUsed: number;
		planMode: boolean;
		cancelled: boolean;
	}) => Promise<AutoContinueDecision | null>;
	/** Sends the nudge into the task's session. Resolves false when the session is gone. */
	sendPrompt: (taskId: string, prompt: string) => Promise<boolean>;
	/**
	 * Reports whether the nudge actually reached the session. The runtime records the decision
	 * before the send, so without this a failed send looked like a delivered nudge.
	 */
	acknowledgeNudge?: (
		taskId: string,
		delivered: boolean,
		error: string | null,
		decisionAt: number | null,
	) => void | Promise<void>;
}

function turnKey(session: AutoContinueSessionLike): string {
	return `${session.state}:${session.updatedAt}`;
}

export function useAutoContinue({
	board,
	sessions,
	enabled,
	evaluate,
	sendPrompt,
	acknowledgeNudge,
}: UseAutoContinueOptions): void {
	const boardRef = useRef(board);
	const sessionsRef = useRef(sessions);
	const evaluateRef = useRef(evaluate);
	const sendPromptRef = useRef(sendPrompt);
	const acknowledgeNudgeRef = useRef(acknowledgeNudge);
	/** Last turn we already decided for, per task, so a summary re-render cannot re-nudge. */
	const lastTurnKeyByTaskIdRef = useRef<Record<string, string>>({});
	/**
	 * Tasks this app run has seen mid-turn. A restart keeps every card, so a session hydrated
	 * from `sessions.json` arrives already carrying the turn the previous run handled. Acting on
	 * it would let every restart re-nudge a `partial` task once; seeing the task run first is what
	 * separates a turn produced in this run from one inherited from the last. A finished turn on
	 * a task we never saw running is adopted instead, which also fails closed.
	 */
	const seenRunningTaskIdsRef = useRef<Set<string>>(new Set());
	const inFlightTaskIdsRef = useRef<Set<string>>(new Set());

	useEffect(() => {
		boardRef.current = board;
	}, [board]);

	useEffect(() => {
		sessionsRef.current = sessions;
	}, [sessions]);

	useEffect(() => {
		evaluateRef.current = evaluate;
	}, [evaluate]);

	useEffect(() => {
		sendPromptRef.current = sendPrompt;
	}, [sendPrompt]);

	useEffect(() => {
		acknowledgeNudgeRef.current = acknowledgeNudge;
	}, [acknowledgeNudge]);

	const maybeNudge = useCallback(async (taskId: string) => {
		if (inFlightTaskIdsRef.current.has(taskId)) {
			return;
		}
		const session = sessionsRef.current[taskId];
		if (!session || !FINISHED_TURN_STATES.includes(session.state)) {
			return;
		}
		if (session.autoContinueDisabled === true) {
			// The user said "not this one". The runtime enforces it too; skipping here keeps the
			// decision call — and a judge call — from happening at all.
			return;
		}
		if (session.pendingGuard) {
			// The guard stopped this turn and is waiting for an answer. `usePendingGuard` owns that
			// conversation; nudging would spend past a question the user has not answered yet.
			return;
		}
		// Auto-continue only applies where the board still considers the task live.
		const selection = findCardSelection(boardRef.current, taskId);
		if (!selection || !AUTO_CONTINUE_COLUMNS.includes(selection.column.id)) {
			return;
		}
		const key = turnKey(session);
		if (lastTurnKeyByTaskIdRef.current[taskId] === key) {
			return;
		}
		lastTurnKeyByTaskIdRef.current[taskId] = key;
		if (session.queuedTurnAt) {
			// The user's own queued message resumes this turn, so the turn is handled. Recording the
			// key keeps it handled even after the runtime clears the marker on dispatch.
			return;
		}
		inFlightTaskIdsRef.current.add(taskId);

		try {
			const decision = await evaluateRef.current({
				taskId,
				taskTitle: selection.card.title,
				taskPrompt: selection.card.prompt,
				finalMessage: session.latestHookActivity?.finalMessage ?? null,
				nudgesUsed: session.autoContinueCount ?? 0,
				// The live session decides plan mode, not the card: `startInPlanMode` is a launch
				// preference ("plan first, then act") and a card keeps it forever, so reading it
				// here suppressed every turn of every plan-first task even once it was in act mode.
				planMode: session.mode === "plan" || session.planOnlyTurn === true,
				// Unreachable in practice (the state gate above already excludes a cancelled
				// session); the runtime keeps its own cancel gate for the same reason.
				cancelled: session.state === "interrupted",
			});
			if (!decision || decision.action !== "continue" || !decision.prompt) {
				return;
			}
			let delivered = false;
			let deliveryError: string | null = null;
			try {
				delivered = await sendPromptRef.current(taskId, decision.prompt);
			} catch (error) {
				deliveryError = error instanceof Error ? error.message : String(error);
			}
			if (!delivered && !deliveryError) {
				deliveryError = "The nudge could not be delivered to the session.";
			}
			await acknowledgeNudgeRef.current?.(taskId, delivered, deliveryError, decision.decisionAt);
		} catch {
			// A failed decision must never break the board; the runtime already fails closed.
		} finally {
			inFlightTaskIdsRef.current.delete(taskId);
		}
	}, []);

	useEffect(() => {
		if (!enabled) {
			// Dropping the keys lets a turn be reconsidered after the user re-enables the feature.
			lastTurnKeyByTaskIdRef.current = {};
			return;
		}
		for (const taskId of Object.keys(sessions)) {
			const session = sessions[taskId];
			if (!session) {
				continue;
			}
			if (!FINISHED_TURN_STATES.includes(session.state)) {
				seenRunningTaskIdsRef.current.add(taskId);
				continue;
			}
			if (session.autoContinueDisabled === true) {
				// Record this turn as handled rather than skipping it outright: re-enabling the switch
				// should apply from the next turn, not nudge the turn the user just vetoed.
				lastTurnKeyByTaskIdRef.current[taskId] = turnKey(session);
				continue;
			}
			if (session.pendingGuard) {
				// Same rule as the guard above, recorded as handled so answering the question starts
				// from the next turn instead of immediately nudging the one that was just stopped.
				lastTurnKeyByTaskIdRef.current[taskId] = turnKey(session);
				continue;
			}
			if (!seenRunningTaskIdsRef.current.has(taskId)) {
				// This turn arrived with the session, not from work we watched happen: it was
				// already handled by whichever run produced it (or predates this app run).
				// Adopt its key so the turn is never nudged, and let a later turn be judged on
				// its own merits.
				lastTurnKeyByTaskIdRef.current[taskId] = turnKey(session);
				continue;
			}
			if (lastTurnKeyByTaskIdRef.current[taskId] === turnKey(session)) {
				continue;
			}
			void maybeNudge(taskId);
		}
	}, [enabled, maybeNudge, sessions]);
}
