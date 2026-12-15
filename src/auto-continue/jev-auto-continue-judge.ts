// Auto-continue judge backed by Jev (TypeSafe System One) over a Decisions endpoint.
//
// The question is deliberately a single `noul`: "is the task finished?". Jev answers with
// P(finished) in [0,1] and we threshold it — no text to parse, one cheap call, and the answer
// carries `usage.cost` so the nudge loop can show what it spent.
//
// Fail closed: a refusal, a missing answer, an unexpected answer type, or a transport error all
// mean "do not nudge". Tier-0 already decided the turn was ambiguous; if the judge cannot form
// an opinion, waiting for the user is the safe branch.

import type { AutoContinueJudge, AutoContinueJudgement, AutoContinueJudgeRequest } from "./auto-continue-judge";
import type { DecisionsClient, DecisionsQuestion, DecisionsResponse } from "./decisions-client";

/**
 * P(finished) at or above this stops the loop. Tune from the cost of each mistake: a false
 * "continue" burns agent tokens, a false "stop" only costs the user one click.
 */
export const DEFAULT_FINISHED_PROBABILITY_THRESHOLD = 0.7;

export const FINISHED_QUESTION_KEY = "task_finished";

/**
 * The second question, asked in the same call: is the agent waiting on the user? An agent that
 * stops to ask "should I do X or Y?" reports `partial` (it sees work left) but must never be
 * nudged, so this is asked explicitly rather than folded into the finished probability — the
 * finished question biases toward "work remains", which is exactly the wrong read here.
 */
export const DECISION_QUESTION_KEY = "awaiting_decision";

export interface JevAutoContinueJudgeOptions {
	client: DecisionsClient;
	/** Provider-specific model id; the provider profile owns the default. */
	model: string;
	finishedThreshold?: number;
}

export function buildFinishedQuestion(): DecisionsQuestion {
	return {
		type: "noul",
		instructions: "Has the agent finished the task, or is it stopping mid-task with work it said it would still do?",
		criteria: {
			true: "The final message shows the asked-for work is complete. Anything left is optional, out of scope, or needs a decision only the user can make.",
			false: "The final message says work remains: a later phase, a next step the agent intends to take, or unfinished edits, tests, or checks.",
		},
	};
}

export function buildDecisionQuestion(): DecisionsQuestion {
	return {
		type: "noul",
		instructions: "Is the agent waiting for the user to make a decision or answer a question before it can go on?",
		criteria: {
			true: "The final message asks the user to choose between options, or poses a question the agent needs answered to proceed. It stopped for that answer.",
			false: "The message reports progress or completion and asks nothing the agent needs answered to continue. A rhetorical question or a courtesy sign-off does not count.",
		},
	};
}

/** State is what Jev reasons over. The task prompt matters as much as the final message: a
 * prompt that asked for one phase only must not be nudged into the next one. */
function buildDecisionState(request: AutoContinueJudgeRequest): Record<string, unknown> {
	return {
		task_title: request.taskTitle,
		task_prompt: request.taskPrompt,
		final_message: request.finalMessage,
		auto_continue_attempt: request.attempt,
		auto_continue_budget: request.nudgeBudget,
	};
}

/** The probability from a `noul` answer, or null when the provider declined / answered otherwise. */
function readNoulProbability(response: DecisionsResponse, key: string): number | null {
	const answer = response.answers[key];
	return answer?.type === "noul" ? answer.noul : null;
}

function resolveJudgement(response: DecisionsResponse, threshold: number): AutoContinueJudgement {
	const costUsd = response.usage.cost ?? null;
	// A decision request outranks the finished question: an agent that stopped for the user's
	// answer is not mid-task, whatever P(finished) says. A refusal / missing / unexpected answer
	// here is "no opinion" (the documented rule), so the finished question still decides.
	const decision = readNoulProbability(response, DECISION_QUESTION_KEY);
	if (decision !== null && decision >= threshold) {
		return {
			shouldContinue: false,
			reason: `Jev P(needs decision)=${decision.toFixed(3)} >= ${threshold}.`,
			awaitingDecision: true,
			costUsd,
		};
	}

	const answer = response.answers[FINISHED_QUESTION_KEY];
	if (!answer) {
		return {
			shouldContinue: false,
			reason: "Jev returned no answer for the finished question.",
			score: null,
			costUsd,
		};
	}
	if (answer.type === "refusal") {
		return { shouldContinue: false, reason: "Jev refused to answer the finished question.", score: null, costUsd };
	}
	if (answer.type !== "noul") {
		return {
			shouldContinue: false,
			reason: `Jev answered with unexpected type "${answer.type}".`,
			score: null,
			costUsd,
		};
	}

	const finished = answer.noul;
	if (finished >= threshold) {
		return {
			shouldContinue: false,
			reason: `Jev P(finished)=${finished.toFixed(3)} >= ${threshold}.`,
			score: finished,
			costUsd,
		};
	}
	return {
		shouldContinue: true,
		reason: `Jev P(finished)=${finished.toFixed(3)} < ${threshold}.`,
		score: finished,
		costUsd,
	};
}

export function createJevAutoContinueJudge(options: JevAutoContinueJudgeOptions): AutoContinueJudge {
	const threshold = options.finishedThreshold ?? DEFAULT_FINISHED_PROBABILITY_THRESHOLD;

	return {
		async judge(request: AutoContinueJudgeRequest): Promise<AutoContinueJudgement> {
			const response = await options.client.create({
				model: options.model,
				sessionId: request.taskId,
				state: buildDecisionState(request),
				questions: {
					[FINISHED_QUESTION_KEY]: buildFinishedQuestion(),
					[DECISION_QUESTION_KEY]: buildDecisionQuestion(),
				},
			});
			return resolveJudgement(response, threshold);
		},
	};
}
