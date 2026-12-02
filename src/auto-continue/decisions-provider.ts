// Provider profiles for the auto-continue decision call.
//
// Tier 1 sends one typed `noul` question to Jev. Jev is reachable two ways with the same envelope:
// OpenRouter's alpha Decisions proxy and TypeSafe's own System One API. The request/response shapes
// match (`decisions-client.ts` validates both), so the only per-provider differences live here:
// endpoint, env var, default model name, whether `session_id` is accepted, and the attribution
// header OpenRouter wants.

import {
	RUNTIME_AUTO_CONTINUE_PROVIDER_DEFAULT_MODEL,
	type RuntimeAutoContinueDecisionsProvider,
} from "../core/api-contract";

export interface DecisionsProviderProfile {
	id: RuntimeAutoContinueDecisionsProvider;
	label: string;
	/** Full decisions endpoint URL. */
	endpoint: string;
	/** Environment variable read as a key fallback. */
	envVar: string;
	/** Default model id for this provider's addressing scheme. */
	defaultModel: string;
	/** OpenRouter groups related calls by `session_id`; TypeSafe's API does not take it. */
	acceptsSessionId: boolean;
	/** Sent as `X-OpenRouter-Title` for OpenRouter app attribution. */
	attributionTitle: string | null;
}

export const DECISIONS_PROVIDER_PROFILES: Record<RuntimeAutoContinueDecisionsProvider, DecisionsProviderProfile> = {
	openrouter: {
		id: "openrouter",
		label: "OpenRouter",
		endpoint: "https://openrouter.ai/api/alpha/decisions",
		envVar: "OPENROUTER_API_KEY",
		defaultModel: RUNTIME_AUTO_CONTINUE_PROVIDER_DEFAULT_MODEL.openrouter,
		acceptsSessionId: true,
		attributionTitle: "Kanban",
	},
	typesafe: {
		id: "typesafe",
		label: "TypeSafe",
		endpoint: "https://api.typesafe.ai/v1/systemone",
		envVar: "TYPESAFE_API_KEY",
		defaultModel: RUNTIME_AUTO_CONTINUE_PROVIDER_DEFAULT_MODEL.typesafe,
		acceptsSessionId: false,
		attributionTitle: null,
	},
};

export function defaultDecisionsModel(provider: RuntimeAutoContinueDecisionsProvider): string {
	return DECISIONS_PROVIDER_PROFILES[provider].defaultModel;
}

/**
 * Rewrites a model id into the addressing scheme of `provider`. Empty input falls back to the
 * provider default; a bare Jev name gains the TypeSafe namespace for OpenRouter, and an
 * OpenRouter-qualified name is unwrapped for the direct API.
 */
export function normalizeDecisionsModel(provider: RuntimeAutoContinueDecisionsProvider, model: string): string {
	const trimmed = model.trim();
	if (provider === "typesafe") {
		const bare = trimmed.replace(/^~?typesafe\//, "").replace(/^~/, "");
		return bare || defaultDecisionsModel(provider);
	}
	if (!trimmed) {
		return defaultDecisionsModel(provider);
	}
	if (trimmed.includes("/")) {
		return trimmed;
	}
	return trimmed === "jev-latest" ? defaultDecisionsModel(provider) : `typesafe/${trimmed}`;
}
