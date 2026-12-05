// Turns a provider failure into the line Kanban shows for it.
//
// The AI SDK's OpenAI-compatible provider strips the upstream body out of an
// in-stream error before any listener sees it: `@ai-sdk/openai-compatible`
// parses the SSE `error` chunk with a schema that drops `error.metadata` and
// enqueues only `error.message`, so a Cline/OpenRouter upstream failure reaches
// Kanban as the bare wrapper "Provider returned error". When that is all that
// survives, an enriched line naming the provider and model (plus a next step and
// where the raw payload would be logged) is more useful than echoing it.

import { isGenericProviderErrorMessage } from "./cline-provider-error";

export interface ProviderFailureContext {
	providerId?: string | null;
	modelId?: string | null;
}

const PROVIDER_LABELS: Record<string, string> = {
	cline: "Cline",
	openrouter: "OpenRouter",
	anthropic: "Anthropic",
	"openai-native": "OpenAI",
	gemini: "Google Gemini",
	vertex: "Google Vertex AI",
	bedrock: "AWS Bedrock",
};

const PROVIDER_FAILURE_HINT =
	"Retry the turn; if it persists, check the provider's status page or dashboard (raw payload: Kanban log when CLINE_LOG_ENABLED=1).";

function formatProviderLabel(providerId: string | null | undefined): string | null {
	const normalized = providerId?.trim();
	if (!normalized) {
		return null;
	}
	const known = PROVIDER_LABELS[normalized.toLowerCase()];
	if (known) {
		return known;
	}
	return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

function formatModelLabel(modelId: string | null | undefined): string | null {
	const normalized = modelId?.trim();
	return normalized ? normalized : null;
}

/**
 * Picks the line to show. A specific message is returned untouched; only a known
 * generic wrapper is replaced with an enriched, actionable line.
 */
export function describeProviderFailure(
	message: string | null | undefined,
	context: ProviderFailureContext = {},
): string | null {
	const normalized = typeof message === "string" ? message.replace(/\s+/g, " ").trim() : "";
	if (!normalized) {
		return null;
	}
	if (!isGenericProviderErrorMessage(normalized)) {
		return normalized;
	}
	const providerLabel = formatProviderLabel(context.providerId);
	const modelLabel = formatModelLabel(context.modelId);
	const subject = providerLabel ? `${providerLabel} provider failed` : "Provider failed";
	const modelSuffix = modelLabel ? ` (${modelLabel})` : "";
	return `${subject}${modelSuffix}: ${normalized}. ${PROVIDER_FAILURE_HINT}`;
}
