// Keeps credential material out of log lines and error text.
//
// Two independent mechanisms, because they catch different failures:
//
//   1. Shape-based patterns catch a credential we have never seen — a provider echoes a key back in
//      an error body, or an upstream (OpenRouter, Zoho, Bitwarden) puts a token in a message.
//   2. Exact-value matching catches anything the resolver has already read. Every resolved secret is
//      remembered here so a line that happens to contain it is scrubbed even when its shape is
//      unremarkable (`bws` access tokens, self-hosted API keys, base64 blobs).
//
// This module must stay dependency-free: the log serializer imports it, and the serializer is used
// from paths that run before anything else is configured.

const REDACTED = "[redacted]";

/** Shortest value worth matching exactly. Below this, scrubbing would mangle ordinary text. */
const MIN_TRACKED_LENGTH = 8;

/** Bounded so a long-lived runtime cannot accumulate every secret it ever saw. */
const MAX_TRACKED_VALUES = 64;

const trackedValues = new Set<string>();

const SHAPE_PATTERNS: readonly RegExp[] = [
	// `Authorization: Bearer <token>` in any casing, including in a serialized object.
	/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/giu,
	// OpenAI / OpenRouter style keys.
	/\bsk-[A-Za-z0-9_-]{8,}/gu,
	// Slack bot/user/app tokens.
	/\bxox[baprs]-[A-Za-z0-9-]{8,}/gu,
	// GitHub tokens (classic and fine-grained).
	/\bgh[pousr]_[A-Za-z0-9]{16,}/gu,
	// `api_key=…`, `apiKey: "…"`, `client_secret=…`, `access_token=…`, `password=…`.
	/\b(?:api[_-]?key|access[_-]?token|refresh[_-]?token|client[_-]?secret|password)["']?\s*[=:]\s*["']?[^\s"'&,;}]{6,}["']?/giu,
];

/**
 * Remember a resolved secret so exact-value scrubbing can catch it later. Called by the resolver;
 * call sites never need to remember anything themselves.
 */
export function rememberSecretValue(value: string | null | undefined): void {
	if (typeof value !== "string") {
		return;
	}
	const trimmed = value.trim();
	// A short or clearly non-secret value would scrub ordinary prose ("true", "localhost").
	if (trimmed.length < MIN_TRACKED_LENGTH) {
		return;
	}
	if (trackedValues.size >= MAX_TRACKED_VALUES) {
		const oldest = trackedValues.values().next();
		if (!oldest.done) {
			trackedValues.delete(oldest.value);
		}
	}
	trackedValues.add(trimmed);
}

/** Drops every remembered value. Used by tests and on a provider change. */
export function forgetSecretValues(): void {
	trackedValues.clear();
}

/**
 * Scrub credential-shaped text and every remembered secret value from `text`.
 * Returns the input unchanged when there is nothing to do, so the hot path allocates nothing.
 */
export function redactSecretsIn(text: string): string {
	if (text.length === 0) {
		return text;
	}
	let result = text;
	for (const pattern of SHAPE_PATTERNS) {
		result = result.replace(pattern, REDACTED);
	}
	for (const value of trackedValues) {
		if (result.includes(value)) {
			result = result.split(value).join(REDACTED);
		}
	}
	return result;
}

/** Convenience for call sites that hold an unknown error value. */
export function redactErrorMessage(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	return redactSecretsIn(message);
}
