// OpenRouter Decisions API client (alpha).
//
// Jev is a TypeSafe "System One" decision model: instead of generating text it answers typed
// questions about `state` and returns a value *with probabilities*. That is exactly what
// auto-continue needs — a probability to threshold on, not free-form prose to coerce.
//
// Contract (verified against the Decisions API reference):
//   POST https://openrouter.ai/api/alpha/decisions
//   { model, state, questions } -> { model, answers, usage, id?, provider? }
//   answers.<key> is discriminated on `type`: noul | choice | score | box | refusal
//   usage is { input_tokens, output_tokens, cost? }
//
// The endpoint is alpha, so everything we depend on is validated and an unrecognised shape is
// an error, never a guess. Callers fail closed on errors (see jev-auto-continue-judge.ts).

import { z } from "zod";

export const OPENROUTER_DECISIONS_URL = "https://openrouter.ai/api/alpha/decisions";

/** OpenRouter's alias for the newest Jev release. Pin `typesafe/jev-1.13` to freeze thresholds. */
export const DEFAULT_JEV_DECISIONS_MODEL = "~typesafe/jev-latest";

const DEFAULT_TIMEOUT_MS = 8_000;

const guidanceSchema = z.union([z.string(), z.record(z.string(), z.unknown()), z.array(z.unknown())]);

export const decisionsNoulQuestionSchema = z.object({
	type: z.literal("noul"),
	instructions: guidanceSchema.optional(),
	criteria: z
		.object({
			true: guidanceSchema.optional(),
			false: guidanceSchema.optional(),
		})
		.optional(),
});

export const decisionsChoiceQuestionSchema = z.object({
	type: z.literal("choice"),
	instructions: guidanceSchema.optional(),
	criteria: z.record(z.string(), guidanceSchema.nullable()),
});

export const decisionsScoreQuestionSchema = z.object({
	type: z.literal("score"),
	instructions: guidanceSchema.optional(),
	criteria: z.array(guidanceSchema).min(1),
});

export const decisionsQuestionSchema = z.discriminatedUnion("type", [
	decisionsNoulQuestionSchema,
	decisionsChoiceQuestionSchema,
	decisionsScoreQuestionSchema,
]);

export type DecisionsQuestion = z.infer<typeof decisionsQuestionSchema>;

const probabilityMapSchema = z.record(z.string(), z.number());

export const decisionsAnswerSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("noul"), noul: z.number(), confidence: z.number().optional() }),
	z.object({
		type: z.literal("choice"),
		choice: z.string(),
		confidence: z.number().optional(),
		probabilities: probabilityMapSchema.optional(),
	}),
	z.object({
		type: z.literal("score"),
		score: z.number(),
		confidence: z.number().optional(),
		probabilities: probabilityMapSchema.optional(),
		legend: z.record(z.string(), guidanceSchema).optional(),
	}),
	z.object({
		type: z.literal("box"),
		box: z.object({ top: z.number(), bottom: z.number(), left: z.number(), right: z.number() }),
		confidence: z.number().optional(),
	}),
	// The provider declined this question. Other answers in the same response still stand.
	z.object({ type: z.literal("refusal") }),
]);

export type DecisionsAnswer = z.infer<typeof decisionsAnswerSchema>;

export const decisionsUsageSchema = z.object({
	input_tokens: z.number(),
	output_tokens: z.number(),
	cost: z.number().optional(),
	is_byok: z.boolean().optional(),
});

export const decisionsResponseSchema = z.object({
	id: z.string().optional(),
	model: z.string(),
	provider: z.string().optional(),
	answers: z.record(z.string(), decisionsAnswerSchema),
	usage: decisionsUsageSchema,
});

export type DecisionsResponse = z.infer<typeof decisionsResponseSchema>;

export interface DecisionsRequest {
	model: string;
	state: string | Record<string, unknown> | unknown[];
	questions: Record<string, DecisionsQuestion>;
	/** Groups related requests for observability; never sent to the provider. */
	sessionId?: string;
}

export class OpenRouterDecisionsError extends Error {
	readonly status: number | null;

	constructor(message: string, status: number | null = null) {
		super(message);
		this.name = "OpenRouterDecisionsError";
		this.status = status;
	}
}

export interface OpenRouterDecisionsClientOptions {
	apiKey: string;
	/** Override for tests or a proxy; defaults to the production endpoint. */
	url?: string;
	/** Sent as `X-OpenRouter-Title` for OpenRouter app attribution. */
	appTitle?: string;
	timeoutMs?: number;
	fetchImpl?: typeof globalThis.fetch;
}

export interface OpenRouterDecisionsClient {
	create(request: DecisionsRequest): Promise<DecisionsResponse>;
}

function readErrorMessage(payload: unknown): string | null {
	const parsed = z
		.object({ error: z.object({ message: z.string().optional(), code: z.number().optional() }) })
		.safeParse(payload);
	return parsed.success ? (parsed.data.error.message ?? null) : null;
}

export function createOpenRouterDecisionsClient(options: OpenRouterDecisionsClientOptions): OpenRouterDecisionsClient {
	const url = options.url ?? OPENROUTER_DECISIONS_URL;
	const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const fetchImpl = options.fetchImpl ?? globalThis.fetch;
	const apiKey = options.apiKey.trim();

	return {
		async create(request: DecisionsRequest): Promise<DecisionsResponse> {
			if (!apiKey) {
				throw new OpenRouterDecisionsError("An OpenRouter API key is required for decisions requests.");
			}

			let response: Response;
			try {
				response = await fetchImpl(url, {
					method: "POST",
					headers: {
						Authorization: `Bearer ${apiKey}`,
						"Content-Type": "application/json",
						...(options.appTitle ? { "X-OpenRouter-Title": options.appTitle } : {}),
					},
					body: JSON.stringify({
						model: request.model,
						state: request.state,
						questions: request.questions,
						...(request.sessionId ? { session_id: request.sessionId } : {}),
					}),
					signal: AbortSignal.timeout(timeoutMs),
				});
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				throw new OpenRouterDecisionsError(`OpenRouter decisions request failed: ${message}`);
			}

			const payload: unknown = await response.json().catch(() => null);
			if (!response.ok) {
				const detail = readErrorMessage(payload);
				throw new OpenRouterDecisionsError(
					`OpenRouter decisions request failed (${response.status})${detail ? `: ${detail}` : "."}`,
					response.status,
				);
			}

			const parsed = decisionsResponseSchema.safeParse(payload);
			if (!parsed.success) {
				throw new OpenRouterDecisionsError(
					"OpenRouter decisions response did not match the documented shape.",
					response.status,
				);
			}
			return parsed.data;
		},
	};
}
