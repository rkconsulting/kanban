// Joins tier 0 (free heuristics) and tier 1 (the Jev decision) into one answer for a finished turn.
//
// Tier 0 always runs first and always runs alone when it says stop: the judge is only asked about
// the ambiguous `partial` turns that survived every gate. The judge may downgrade a `continue` into
// a `stop`, never the reverse.

import type { RuntimeTaskSessionSummary } from "../core/api-contract";
import type { AutoContinueJudge } from "./auto-continue-judge";
import type { AutoContinueRecord } from "./auto-continue-record";
import { type AutoContinueDecision, decideAutoContinue } from "./decide-auto-continue";

export interface EvaluateAutoContinueRequest {
	taskId: string;
	taskTitle: string;
	taskPrompt: string;
	/** Final assistant message of the turn that just finished. */
	finalMessage: string | null;
	/** Nudges already spent on this task. */
	nudgesUsed: number;
	planMode: boolean;
	/** True when the user stopped the session or a newer turn superseded this one. */
	cancelled: boolean;
}

export type AutoContinueDecisionSource = "heuristic" | "judge";

export interface EvaluateAutoContinueResult {
	action: "continue" | "stop";
	reason: string;
	source: AutoContinueDecisionSource;
	/** Prompt to send into the session; only present when `action` is `continue`. */
	prompt?: string;
	/** 1-based attempt number; only present when `action` is `continue`. */
	attempt?: number;
	/** USD spent on the decision call, when the judge ran and the provider reported a price. */
	costUsd?: number | null;
	/** The judge's P(finished), when tier 1 ran. */
	judgeScore?: number | null;
	/** Set when the judge failed rather than decided, so the failure survives to the UI. */
	error?: string | null;
}

/**
 * The summary record for a decision that was actually made. A failed *evaluation* has no result
 * to convert, so its caller builds the record with an `error` instead.
 */
export function toAutoContinueRecord(result: EvaluateAutoContinueResult): AutoContinueRecord {
	return {
		action: result.action,
		reason: result.reason,
		source: result.source,
		costUsd: result.costUsd ?? null,
		judgeScore: result.judgeScore ?? null,
		error: result.error ?? null,
	};
}

export interface EvaluateAutoContinueInput {
	request: EvaluateAutoContinueRequest;
	summary: RuntimeTaskSessionSummary | null;
	enabled: boolean;
	nudgeBudget: number;
	/** When false, the agent's own report is the only gate (judge outage escape hatch). */
	judgeConfirmationEnabled: boolean;
	/** Absent when no API key is configured: tier 0 still decides, tier 1 is skipped. */
	judge?: AutoContinueJudge | null;
}

function toStop(
	reason: string,
	source: AutoContinueDecisionSource,
	error: string | null = null,
): EvaluateAutoContinueResult {
	return { action: "stop", reason, source, error };
}

export async function evaluateAutoContinue(input: EvaluateAutoContinueInput): Promise<EvaluateAutoContinueResult> {
	const tierZero: AutoContinueDecision = decideAutoContinue({
		enabled: input.enabled,
		// Read from the summary, not the request: "don't nudge this task" is runtime state, and the
		// browser's copy of it can lag behind the click that set it.
		userDisabled: input.summary?.autoContinueDisabled === true,
		// Every task session the runtime launches belongs to Kanban; a hand-typed session in a
		// task terminal shows up as an interrupted/idle summary without our provenance.
		provenance: "kanban",
		cancelled: input.request.cancelled,
		planMode: input.request.planMode,
		sessionState: input.summary?.state ?? "idle",
		finalMessage: input.request.finalMessage,
		latestTurnCheckpoint: input.summary?.latestTurnCheckpoint ?? null,
		previousTurnCheckpoint: input.summary?.previousTurnCheckpoint ?? null,
		nudgesUsed: input.request.nudgesUsed,
		nudgeBudget: input.nudgeBudget,
	});

	if (tierZero.action === "stop") {
		return toStop(tierZero.reason, "heuristic");
	}

	const judge = input.judgeConfirmationEnabled ? (input.judge ?? null) : null;
	if (!judge) {
		return {
			action: "continue",
			reason: `${tierZero.reason} (${
				input.judgeConfirmationEnabled ? "no judge configured" : "judge confirmation disabled"
			})`,
			source: "heuristic",
			prompt: tierZero.prompt,
			attempt: tierZero.attempt,
			costUsd: null,
		};
	}

	let judgement: Awaited<ReturnType<AutoContinueJudge["judge"]>>;
	try {
		judgement = await judge.judge({
			taskId: input.request.taskId,
			taskTitle: input.request.taskTitle,
			taskPrompt: input.request.taskPrompt,
			finalMessage: input.request.finalMessage ?? "",
			attempt: tierZero.attempt,
			nudgeBudget: input.nudgeBudget,
		});
	} catch (error) {
		// A judge failure is not a reason to nudge: fail closed. The message is kept as the
		// structured `error` too, because a stop nobody can explain looks exactly like an idle loop.
		const message = error instanceof Error ? error.message : String(error);
		return toStop(`judge_failed: ${message}`, "judge", message);
	}

	const judgeScore = judgement.score ?? null;
	if (!judgement.shouldContinue) {
		// A decision stop records the same reason the deterministic detector uses, so the two layers
		// are indistinguishable in the record and the UI needs only one label.
		if (judgement.awaitingDecision) {
			return {
				action: "stop",
				reason: "awaiting_decision",
				source: "judge",
				costUsd: judgement.costUsd ?? null,
				judgeScore: null,
			};
		}
		return {
			action: "stop",
			reason: judgement.reason,
			source: "judge",
			costUsd: judgement.costUsd ?? null,
			judgeScore,
		};
	}

	return {
		action: "continue",
		reason: judgement.reason,
		source: "judge",
		prompt: tierZero.prompt,
		attempt: tierZero.attempt,
		costUsd: judgement.costUsd ?? null,
		judgeScore,
	};
}
