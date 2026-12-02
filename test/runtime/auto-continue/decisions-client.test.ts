import { describe, expect, it, vi } from "vitest";

import {
	createDecisionsClient,
	type DecisionsClientOptions,
	DecisionsError,
	type DecisionsRequest,
} from "../../../src/auto-continue/decisions-client";
import { DECISIONS_PROVIDER_PROFILES } from "../../../src/auto-continue/decisions-provider";

const OPENROUTER_URL = DECISIONS_PROVIDER_PROFILES.openrouter.endpoint;
const TYPESAFE_URL = DECISIONS_PROVIDER_PROFILES.typesafe.endpoint;

const REQUEST: DecisionsRequest = {
	model: "~typesafe/jev-latest",
	state: { ticket: "Checkout is blank." },
	questions: {
		is_bug: { type: "noul", instructions: "Is this a defect?" },
	},
	sessionId: "task-1",
};

const RESPONSE_BODY = {
	id: "gen-dec-1",
	model: "typesafe/jev-1.13-20260917",
	provider: "TypeSafe",
	answers: { is_bug: { type: "noul", noul: 0.96 } },
	usage: { input_tokens: 476, output_tokens: 70, cost: 0.000019992 },
};

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

function clientWith(
	fetchImpl: ReturnType<typeof vi.fn>,
	overrides: Omit<Partial<DecisionsClientOptions>, "fetchImpl"> = {},
) {
	return createDecisionsClient({
		apiKey: "sk-or-test",
		url: OPENROUTER_URL,
		fetchImpl: fetchImpl as unknown as typeof globalThis.fetch,
		...overrides,
	});
}

describe("createDecisionsClient", () => {
	it("posts the OpenRouter envelope with attribution and session id", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse(RESPONSE_BODY));
		const client = clientWith(fetchImpl, { appTitle: "Kanban" });

		const result = await client.create(REQUEST);

		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe(OPENROUTER_URL);
		expect(init.method).toBe("POST");
		const headers = init.headers as Record<string, string>;
		expect(headers.Authorization).toBe("Bearer sk-or-test");
		expect(headers["X-OpenRouter-Title"]).toBe("Kanban");
		expect(JSON.parse(String(init.body))).toEqual({
			model: "~typesafe/jev-latest",
			state: { ticket: "Checkout is blank." },
			questions: { is_bug: { type: "noul", instructions: "Is this a defect?" } },
			session_id: "task-1",
		});
		expect(result.answers.is_bug).toEqual({ type: "noul", noul: 0.96 });
		expect(result.usage.cost).toBe(0.000019992);
	});

	it("posts to TypeSafe without session id support or attribution", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse({ ...RESPONSE_BODY, id: undefined }));
		const client = clientWith(fetchImpl, {
			url: TYPESAFE_URL,
			includeSessionId: false,
		});

		await client.create({ ...REQUEST, model: "jev-latest" });

		const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toBe(TYPESAFE_URL);
		const headers = init.headers as Record<string, string>;
		expect(headers).not.toHaveProperty("X-OpenRouter-Title");
		expect(JSON.parse(String(init.body))).toEqual({
			model: "jev-latest",
			state: { ticket: "Checkout is blank." },
			questions: { is_bug: { type: "noul", instructions: "Is this a defect?" } },
		});
	});

	it("parses a refusal answer", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({
				model: "typesafe/jev-1.13",
				answers: { is_bug: { type: "refusal" } },
				usage: { input_tokens: 10, output_tokens: 0 },
			}),
		);

		const result = await clientWith(fetchImpl).create(REQUEST);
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

		await clientWith(fetchImpl).create({ ...REQUEST, sessionId: undefined });
		const [, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
		expect(JSON.parse(String(init.body))).not.toHaveProperty("session_id");
	});

	it("raises the provider message on a failed request", async () => {
		const fetchImpl = vi.fn(async () =>
			jsonResponse({ error: { code: 402, message: "Insufficient credits. Add more using credits." } }, 402),
		);

		const error = await clientWith(fetchImpl)
			.create(REQUEST)
			.catch((caught: unknown) => caught);
		expect(error).toBeInstanceOf(DecisionsError);
		expect((error as DecisionsError).status).toBe(402);
		expect((error as DecisionsError).message).toContain("Insufficient credits");
	});

	it("fails closed when the response shape is not recognised", async () => {
		const fetchImpl = vi.fn(async () => jsonResponse({ answers: {}, model: "typesafe/jev-1.13" }));
		const client = clientWith(fetchImpl);

		await expect(client.create(REQUEST)).rejects.toThrow(/did not match the documented shape/);
	});

	it("fails closed on a transport error", async () => {
		const fetchImpl = vi.fn(async () => {
			throw new Error("getaddrinfo ENOTFOUND openrouter.ai");
		});

		await expect(clientWith(fetchImpl).create(REQUEST)).rejects.toThrow(/ENOTFOUND/);
	});

	it("refuses to call without an api key", async () => {
		const fetchImpl = vi.fn();
		const client = clientWith(fetchImpl, { apiKey: "   " });

		await expect(client.create(REQUEST)).rejects.toThrow(/API key is required/);
		expect(fetchImpl).not.toHaveBeenCalled();
	});
});
