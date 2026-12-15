import { describe, expect, it, vi } from "vitest";

import type { AutoContinueJudgeRequest } from "../../../src/auto-continue/auto-continue-judge";
import type { DecisionsClient, DecisionsRequest, DecisionsResponse } from "../../../src/auto-continue/decisions-client";
import {
	buildDecisionQuestion,
	createJevAutoContinueJudge,
	DECISION_QUESTION_KEY,
	DEFAULT_FINISHED_PROBABILITY_THRESHOLD,
	FINISHED_QUESTION_KEY,
} from "../../../src/auto-continue/jev-auto-continue-judge";

const MODEL = "~typesafe/jev-latest";

const REQUEST: AutoContinueJudgeRequest = {
	taskId: "task-1",
	taskTitle: "Startup freeze",
	taskPrompt: "Fix the startup freeze. Phase 1 only: profile the boot path.",
	finalMessage: "Profiled the boot path. Phase 2 (the actual fix) is next.",
	attempt: 1,
	nudgeBudget: 3,
};

function clientReturning(response: DecisionsResponse): {
	client: DecisionsClient;
	create: ReturnType<typeof vi.fn>;
} {
	const create = vi.fn(async (_request: DecisionsRequest) => response);
	return { client: { create }, create };
}

function noulResponse(noul: number, cost?: number): DecisionsResponse {
	return {
		model: "typesafe/jev-1.13-20260917",
		answers: {
			[FINISHED_QUESTION_KEY]: { type: "noul", noul },
		},
		usage: { input_tokens: 476, output_tokens: 70, ...(cost === undefined ? {} : { cost }) },
	};
}

describe("createJevAutoContinueJudge", () => {
	it("continues when Jev is not convinced the task is finished", async () => {
		const { client } = clientReturning(noulResponse(0.12, 0.00002));
		const judge = createJevAutoContinueJudge({ client, model: MODEL });

		const judgement = await judge.judge(REQUEST);

		expect(judgement.shouldContinue).toBe(true);
		expect(judgement.reason).toContain("P(finished)=0.120");
		expect(judgement.costUsd).toBe(0.00002);
	});

	it("stops when P(finished) reaches the threshold", async () => {
		const { client } = clientReturning(noulResponse(DEFAULT_FINISHED_PROBABILITY_THRESHOLD));
		const judge = createJevAutoContinueJudge({ client, model: MODEL });

		const judgement = await judge.judge(REQUEST);
		expect(judgement.shouldContinue).toBe(false);
	});

	it("honours a custom threshold", async () => {
		const { client } = clientReturning(noulResponse(0.5));
		const judge = createJevAutoContinueJudge({ client, model: MODEL, finishedThreshold: 0.4 });

		expect((await judge.judge(REQUEST)).shouldContinue).toBe(false);
	});

	it("fails closed when Jev refuses the question", async () => {
		const { client } = clientReturning({
			model: "typesafe/jev-1.13",
			answers: { [FINISHED_QUESTION_KEY]: { type: "refusal" } },
			usage: { input_tokens: 10, output_tokens: 0 },
		});
		const judge = createJevAutoContinueJudge({ client, model: MODEL });

		const judgement = await judge.judge(REQUEST);
		expect(judgement.shouldContinue).toBe(false);
		expect(judgement.reason).toContain("refused");
	});

	it("fails closed when the answer is missing", async () => {
		const { client } = clientReturning({
			model: "typesafe/jev-1.13",
			answers: {},
			usage: { input_tokens: 10, output_tokens: 0 },
		});
		const judge = createJevAutoContinueJudge({ client, model: MODEL });

		const judgement = await judge.judge(REQUEST);
		expect(judgement.shouldContinue).toBe(false);
		expect(judgement.reason).toContain("no answer");
	});

	it("sends the task prompt and final message as typed state", async () => {
		const { client, create } = clientReturning(noulResponse(0.2));
		const judge = createJevAutoContinueJudge({ client, model: MODEL });

		await judge.judge(REQUEST);

		const sent = create.mock.calls[0]?.[0] as DecisionsRequest;
		expect(sent.model).toBe(MODEL);
		expect(sent.sessionId).toBe("task-1");
		expect(sent.state).toEqual({
			task_title: "Startup freeze",
			task_prompt: "Fix the startup freeze. Phase 1 only: profile the boot path.",
			final_message: "Profiled the boot path. Phase 2 (the actual fix) is next.",
			auto_continue_attempt: 1,
			auto_continue_budget: 3,
		});
		expect(sent.questions[FINISHED_QUESTION_KEY]).toMatchObject({ type: "noul" });
	});

	it("uses the configured model", async () => {
		const { client, create } = clientReturning(noulResponse(0.9));
		const judge = createJevAutoContinueJudge({ client, model: "typesafe/jev-1.13" });

		await judge.judge(REQUEST);
		expect((create.mock.calls[0]?.[0] as DecisionsRequest).model).toBe("typesafe/jev-1.13");
	});

	it("asks the decision question in the same call", async () => {
		const { client, create } = clientReturning(noulResponse(0.2));
		const judge = createJevAutoContinueJudge({ client, model: MODEL });

		await judge.judge(REQUEST);

		const sent = create.mock.calls[0]?.[0] as DecisionsRequest;
		expect(sent.questions[DECISION_QUESTION_KEY]).toEqual(buildDecisionQuestion());
	});

	it("stops when Jev thinks the agent is waiting on a decision", async () => {
		const { client } = clientReturning({
			model: "typesafe/jev-1.13",
			answers: {
				// Work remains (a low finished probability) but the agent asked the user to choose.
				[FINISHED_QUESTION_KEY]: { type: "noul", noul: 0.1 },
				[DECISION_QUESTION_KEY]: { type: "noul", noul: 0.92 },
			},
			usage: { input_tokens: 10, output_tokens: 5, cost: 0.00003 },
		});
		const judge = createJevAutoContinueJudge({ client, model: MODEL });

		const judgement = await judge.judge(REQUEST);
		expect(judgement.shouldContinue).toBe(false);
		expect(judgement.awaitingDecision).toBe(true);
		expect(judgement.reason).toContain("needs decision");
		expect(judgement.costUsd).toBe(0.00003);
	});

	it("still nudges when the decision probability is under the threshold", async () => {
		const { client } = clientReturning({
			model: "typesafe/jev-1.13",
			answers: {
				[FINISHED_QUESTION_KEY]: { type: "noul", noul: 0.1 },
				[DECISION_QUESTION_KEY]: { type: "noul", noul: 0.2 },
			},
			usage: { input_tokens: 10, output_tokens: 5 },
		});
		const judge = createJevAutoContinueJudge({ client, model: MODEL });

		expect((await judge.judge(REQUEST)).shouldContinue).toBe(true);
	});

	it("falls through to the finished question when the decision question is refused", async () => {
		const { client } = clientReturning({
			model: "typesafe/jev-1.13",
			answers: {
				[FINISHED_QUESTION_KEY]: { type: "noul", noul: 0.1 },
				[DECISION_QUESTION_KEY]: { type: "refusal" },
			},
			usage: { input_tokens: 10, output_tokens: 5 },
		});
		const judge = createJevAutoContinueJudge({ client, model: MODEL });

		const judgement = await judge.judge(REQUEST);
		expect(judgement.shouldContinue).toBe(true);
		expect(judgement.awaitingDecision).toBeUndefined();
	});
});
