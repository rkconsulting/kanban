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
import type { BoardData } from "@/types";

/** Session states that mean "the agent finished a turn" rather than "is still working". */
const FINISHED_TURN_STATES: readonly string[] = ["idle", "awaiting_review"];

export interface AutoContinueSessionLike {
	state: string;
	updatedAt: number;
	latestHookActivity?: { finalMessage?: string | null } | null;
	/** Nudges the runtime has already recorded for this task. */
	autoContinueCount?: number;
}

export interface AutoContinueDecision {
	action: "continue" | "stop";
	prompt: string | null;
	attempt: number | null;
	costUsd: number | null;
	reason: string;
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
	/** Called after a nudge was actually sent, so the caller can bump its counter. */
	onNudgeSent?: (taskId: string, decision: AutoContinueDecision) => void;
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
	onNudgeSent,
}: UseAutoContinueOptions): void {
	const boardRef = useRef(board);
	const sessionsRef = useRef(sessions);
	const evaluateRef = useRef(evaluate);
	const sendPromptRef = useRef(sendPrompt);
	const onNudgeSentRef = useRef(onNudgeSent);
	/** Last turn we already decided for, per task, so a summary re-render cannot re-nudge. */
	const lastTurnKeyByTaskIdRef = useRef<Record<string, string>>({});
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
		onNudgeSentRef.current = onNudgeSent;
	}, [onNudgeSent]);

	const maybeNudge = useCallback(async (taskId: string) => {
		if (inFlightTaskIdsRef.current.has(taskId)) {
			return;
		}
		const session = sessionsRef.current[taskId];
		if (!session || !FINISHED_TURN_STATES.includes(session.state)) {
			return;
		}
		// Auto-continue only applies while the card is being worked on.
		const selection = findCardSelection(boardRef.current, taskId);
		if (!selection || selection.column.id !== "in_progress") {
			return;
		}
		const key = turnKey(session);
		if (lastTurnKeyByTaskIdRef.current[taskId] === key) {
			return;
		}
		lastTurnKeyByTaskIdRef.current[taskId] = key;
		inFlightTaskIdsRef.current.add(taskId);

		try {
			const decision = await evaluateRef.current({
				taskId,
				taskTitle: selection.card.title,
				taskPrompt: selection.card.prompt,
				finalMessage: session.latestHookActivity?.finalMessage ?? null,
				nudgesUsed: session.autoContinueCount ?? 0,
				planMode: selection.card.startInPlanMode === true,
				cancelled: session.state === "interrupted",
			});
			if (!decision || decision.action !== "continue" || !decision.prompt) {
				return;
			}
			const sent = await sendPromptRef.current(taskId, decision.prompt);
			if (sent) {
				onNudgeSentRef.current?.(taskId, decision);
			}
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
			if (!session || !FINISHED_TURN_STATES.includes(session.state)) {
				continue;
			}
			if (lastTurnKeyByTaskIdRef.current[taskId] === turnKey(session)) {
				continue;
			}
			void maybeNudge(taskId);
		}
	}, [enabled, maybeNudge, sessions]);
}
