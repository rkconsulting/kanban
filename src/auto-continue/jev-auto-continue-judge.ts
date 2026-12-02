// Auto-continue judge backed by Jev (TypeSafe System One) over OpenRouter's Decisions API.
//
// The question is deliberately a single `noul`: "is the task finished?". Jev answers with
// P(finished) in [0,1] and we threshold it — no text to parse, one cheap call, and the answer
// carries `usage.cost` so the nudge loop can show what it spent.
//
// Fail closed: a refusal, a missing answer, an unexpected answer type, or a transport error all
// mean "do not nudge". Tier-0 already decided the turn was ambiguous; if the judge cannot form
// an opinion, waiting for the user is the safe branch.

import type { AutoContinueJudge, AutoContinueJudgement, AutoContinueJudgeRequest } from "./auto-continue-judge";
import {
	createOpenRouterDecisionsClient,
	DEFAULT_JEV_DECISIONS_MODEL,
	type DecisionsQuestion,
	type DecisionsResponse,
	type OpenRouterDecisionsClient,
} from "./openrouter-decisions";

/**
 * P(finished) at or above this stops the loop. Tune from the cost of each mistake: a false
 * "continue" burns agent tokens, a false "stop" only costs the user one click.
 */
export const DEFAULT_FINISHED_PROBABILITY_THRESHOLD = 0.7;

export const FINISHED_QUESTION_KEY = "task_finished";

export interface JevAutoContinueJudgeOptions {
	client: OpenRouterDecisionsClient;
	/** Defaults to `~typesafe/jev-latest`; pin `typesafe/jev-1.13` to freeze thresholds. */
	model?: string;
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

function resolveJudgement(response: DecisionsResponse, threshold: number): AutoContinueJudgement {
	const costUsd = response.usage.cost ?? null;
	const answer = response.answers[FINISHED_QUESTION_KEY];
	if (!answer) {
		return { shouldContinue: false, reason: "Jev returned no answer for the finished question.", costUsd };
	}
	if (answer.type === "refusal") {
		return { shouldContinue: false, reason: "Jev refused to answer the finished question.", costUsd };
	}
	if (answer.type !== "noul") {
		return { shouldContinue: false, reason: `Jev answered with unexpected type "${answer.type}".`, costUsd };
	}

	const finished = answer.noul;
	if (finished >= threshold) {
		return {
			shouldContinue: false,
			reason: `Jev P(finished)=${finished.toFixed(3)} >= ${threshold}.`,
			costUsd,
		};
	}
	return {
		shouldContinue: true,
		reason: `Jev P(finished)=${finished.toFixed(3)} < ${threshold}.`,
		costUsd,
	};
}

export function createJevAutoContinueJudge(options: JevAutoContinueJudgeOptions): AutoContinueJudge {
	const model = options.model ?? DEFAULT_JEV_DECISIONS_MODEL;
	const threshold = options.finishedThreshold ?? DEFAULT_FINISHED_PROBABILITY_THRESHOLD;

	return {
		async judge(request: AutoContinueJudgeRequest): Promise<AutoContinueJudgement> {
			const response = await options.client.create({
				model,
				sessionId: request.taskId,
				state: buildDecisionState(request),
				questions: { [FINISHED_QUESTION_KEY]: buildFinishedQuestion() },
			});
			return resolveJudgement(response, threshold);
		},
	};
}

/**
 * Builds the default judge from `OPENROUTER_API_KEY`. Returns null when no key is configured so
 * callers can simply skip judging instead of handling an error.
 */
export function createJevAutoContinueJudgeFromEnv(
	options: Omit<JevAutoContinueJudgeOptions, "client"> & { apiKey?: string } = {},
): AutoContinueJudge | null {
	const apiKey = (options.apiKey ?? process.env.OPENROUTER_API_KEY ?? "").trim();
	if (!apiKey) {
		return null;
	}
	const client = createOpenRouterDecisionsClient({ apiKey, appTitle: "Kanban" });
	return createJevAutoContinueJudge({
		client,
		...(options.model ? { model: options.model } : {}),
		...(options.finishedThreshold !== undefined ? { finishedThreshold: options.finishedThreshold } : {}),
	});
}
