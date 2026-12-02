import { describe, expect, it, vi } from "vitest";

import {
	createOpenRouterDecisionsClient,
	type DecisionsRequest,
	OPENROUTER_DECISIONS_URL,
	OpenRouterDecisionsError,
} from "../../../src/auto-continue/openrouter-decisions";

const REQUEST: DecisionsRequest = {
	model: "~typesafe/jev-latest",
	state: { ticket: "Checkout is blank." },
	questions: {
		is_bug: { type: "noul", instructions: "Is this a defect?" },
	},
	sessionId: "task-1",
};

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("createOpenRouterDecisionsClient", () => {
	it("posts the documented envelope and returns typed answers", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({
				id: "gen-dec-1",
				model: "typesafe/jev-1.13-20260917",
				provider: "TypeSafe",
				answers: { is_bug: { type: "noul", noul: 0.96 } },
				usage: { input_tokens: 476, output_tokens: 70, cost: 0.000019992 },
			}),
		);
		const client = createOpenRouterDecisionsClient({ apiKey: "sk-or-test", fetchImpl });

		const result = await client.create(REQUEST);

		expect(fetchImpl).toHaveBeenCalledTimes(1);
		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe(OPENROUTER_DECISIONS_URL);
		expect(init.method).toBe("POST");
		expect((init.headers as Record<string, string>).Authorization).toBe("Bearer sk-or-test");
		expect(JSON.parse(String(init.body))).toEqual({
			model: "~typesafe/jev-latest",
			state: { ticket: "Checkout is blank." },
			questions: { is_bug: { type: "noul", instructions: "Is this a defect?" } },
			session_id: "task-1",
		});
		expect(result.answers.is_bug).toEqual({ type: "noul", noul: 0.96 });
		expect(result.usage.cost).toBe(0.000019992);
	});

	it("parses a refusal answer", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({
				model: "typesafe/jev-1.13",
				answers: { is_bug: { type: "refusal" } },
				usage: { input_tokens: 10, output_tokens: 0 },
			}),
		);
		const client = createOpenRouterDecisionsClient({ apiKey: "sk-or-test", fetchImpl });

		const result = await client.create(REQUEST);
		expect(result.answers.is_bug).toEqual({ type: "refusal" });
	});

	it("omits session_id when none is given", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({
				model: "typesafe/jev-1.13",
				answers: {},
				usage: { input_tokens: 1, output_tokens: 1 },
			}),
		);
		const client = createOpenRouterDecisionsClient({ apiKey: "sk-or-test", fetchImpl });

		await client.create({ ...REQUEST, sessionId: undefined });
		const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(JSON.parse(String(init.body))).not.toHaveProperty("session_id");
	});

	it("raises the provider message on a failed request", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ error: { code: 402, message: "Insufficient credits. Add more using credits." } }, 402),
		);
		const client = createOpenRouterDecisionsClient({ apiKey: "sk-or-test", fetchImpl });

		const error = await client.create(REQUEST).catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(OpenRouterDecisionsError);
		expect((error as OpenRouterDecisionsError).status).toBe(402);
		expect((error as OpenRouterDecisionsError).message).toContain("Insufficient credits");
	});

	it("fails closed when the response shape is not recognised", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse({ answers: {}, model: "typesafe/jev-1.13" }));
		const client = createOpenRouterDecisionsClient({ apiKey: "sk-or-test", fetchImpl });

		await expect(client.create(REQUEST)).rejects.toThrow(/did not match the documented shape/);
	});

	it("fails closed on a transport error", async () => {
		const fetchImpl = vi.fn(async () => {
			throw new Error("getaddrinfo ENOTFOUND openrouter.ai");
		});
		const client = createOpenRouterDecisionsClient({ apiKey: "sk-or-test", fetchImpl });

		await expect(client.create(REQUEST)).rejects.toThrow(/ENOTFOUND/);
	});

	it("refuses to call without an api key", async () => {
		const fetchImpl = vi.fn();
		const client = createOpenRouterDecisionsClient({ apiKey: "   ", fetchImpl });

		await expect(client.create(REQUEST)).rejects.toThrow(/API key is required/);
		expect(fetchImpl).not.toHaveBeenCalled();
	});
});
