import { afterEach, describe, expect, it, vi } from "vitest";

import type { AutoContinueJudgeRequest } from "../../../src/auto-continue/auto-continue-judge";
import { createAutoContinueJudge } from "../../../src/auto-continue/auto-continue-judge-factory";

const REQUEST: AutoContinueJudgeRequest = {
	taskId: "task-1",
	taskTitle: "Startup freeze",
	taskPrompt: "Fix the startup freeze.",
	finalMessage: "Still profiling the boot path.",
	attempt: 1,
	nudgeBudget: 3,
};

function jsonResponse(body: unknown): Response {
	return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
}

function stubFetch(): ReturnType<typeof vi.fn> {
	const fetchImpl = vi.fn(async () =>
		jsonResponse({
			model: "jev-1.14.0",
			answers: { task_finished: { type: "noul", noul: 0.1 } },
			usage: { input_tokens: 12, output_tokens: 3 },
		}),
	);
	vi.stubGlobal("fetch", fetchImpl);
	return fetchImpl;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("createAutoContinueJudge", () => {
	it("returns null without a key", () => {
		expect(
			createAutoContinueJudge({
				provider: "openrouter",
				apiKey: "   ",
				model: "~typesafe/jev-latest",
				finishedThreshold: 0.7,
			}),
		).toBeNull();
	});

	it("calls OpenRouter with attribution and a session id", async () => {
		const fetchImpl = stubFetch();
		const judge = createAutoContinueJudge({
			provider: "openrouter",
			apiKey: "sk-or-test",
			model: "~typesafe/jev-latest",
			finishedThreshold: 0.7,
		});

		const judgement = await judge?.judge(REQUEST);

		expect(judgement?.shouldContinue).toBe(true);
		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe("https://openrouter.ai/api/alpha/decisions");
		expect((init.headers as Record<string, string>)["X-OpenRouter-Title"]).toBe("Kanban");
		const body = JSON.parse(String(init.body)) as Record<string, unknown>;
		expect(body.model).toBe("~typesafe/jev-latest");
		expect(body.session_id).toBe("task-1");
	});

	it("calls TypeSafe directly without attribution or a session id", async () => {
		const fetchImpl = stubFetch();
		const judge = createAutoContinueJudge({
			provider: "typesafe",
			apiKey: "ts-test",
			model: "jev-latest",
			finishedThreshold: 0.7,
		});

		await judge?.judge(REQUEST);

		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe("https://api.typesafe.ai/v1/systemone");
		expect((init.headers as Record<string, string>)["X-OpenRouter-Title"]).toBeUndefined();
		expect((init.headers as Record<string, string>).Authorization).toBe("Bearer ts-test");
		const body = JSON.parse(String(init.body)) as Record<string, unknown>;
		expect(body.model).toBe("jev-latest");
		expect(body).not.toHaveProperty("session_id");
	});
});
