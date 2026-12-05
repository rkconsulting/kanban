// Turns a provider error payload into the single most useful line of text.
//
// The Cline SDK reports provider failures with the provider's own top-level
// message ("Provider returned error"), while the text that actually explains the
// failure lives deeper in the response: OpenRouter-style envelopes keep it in
// `error.metadata.raw`, and the AI SDK error the SDK collapsed still carries the
// raw `responseBody`, the parsed `data` and its `cause`. Unwrapping happens here
// so the session service, the event adapter and the UI all agree on what to
// show.

/** Provider bodies can be large (request echoes included); keep summaries bounded. */
const MAX_PROVIDER_ERROR_DETAIL_LENGTH = 2000;

/**
 * Depth guard for defensive unwrapping of unknown payload shapes. Provider
 * envelopes are legitimately deep (error → cause → responseBody → error →
 * metadata → raw → error → message), so this only stops runaway recursion.
 */
const MAX_UNWRAP_DEPTH = 12;

/** Fields that hold a further error payload before any display message. */
const NESTED_PAYLOAD_KEYS = ["error", "data", "responseBody", "body", "payload", "cause"] as const;

/** OpenRouter-style envelopes keep the upstream provider body in `metadata.raw`. */
const METADATA_DETAIL_KEYS = ["raw", "detail", "message"] as const;

/**
 * Wrapper messages that say nothing about the failure. When the SDK reports one
 * of these, a detail unwrapped from the provider payload is always better.
 */
const GENERIC_PROVIDER_ERROR_PATTERNS = [
	"provider returned error",
	"upstream provider error",
	"provider error",
	"model stream failed",
	"api call error",
	"ai_apicallerror",
	"unknown agent error",
	"unknown error",
	"internal server error",
	"bad gateway",
	"service unavailable",
	"gateway timeout",
	"empty response body",
];

type UnknownRecord = Record<string, unknown>;

function asRecord(value: unknown): UnknownRecord | null {
	return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as UnknownRecord) : null;
}

function normalizeToOneLine(value: string): string | null {
	const collapsed = value.replace(/\s+/g, " ").trim();
	return collapsed.length > 0 ? collapsed : null;
}

function truncate(value: string): string {
	if (value.length <= MAX_PROVIDER_ERROR_DETAIL_LENGTH) {
		return value;
	}
	return `${value.slice(0, MAX_PROVIDER_ERROR_DETAIL_LENGTH - 1).trimEnd()}…`;
}

function parseJsonPayload(value: string): unknown {
	const trimmed = value.trim();
	if (!trimmed.startsWith("{") && !trimmed.startsWith("[")) {
		return null;
	}
	try {
		return JSON.parse(trimmed);
	} catch {
		return null;
	}
}

function readArrayDetail(
	value: readonly unknown[],
	seen: Set<unknown>,
	depth: number,
	requireSpecific: boolean,
): string | null {
	for (const entry of value) {
		const detail = readDetail(entry, seen, depth + 1, requireSpecific);
		if (detail) {
			return detail;
		}
	}
	return null;
}

function readMetadataDetail(
	record: UnknownRecord,
	seen: Set<unknown>,
	depth: number,
	requireSpecific: boolean,
): string | null {
	const metadata = asRecord(record.metadata);
	if (!metadata) {
		return null;
	}
	for (const key of METADATA_DETAIL_KEYS) {
		const detail = readDetail(metadata[key], seen, depth + 1, requireSpecific);
		if (detail) {
			return detail;
		}
	}
	return null;
}

/**
 * A generic wrapper (`Provider returned error`) says nothing about the failure, so the
 * specific-search pass rejects it and keeps looking for a sibling that does. The
 * permissive pass (used only when nothing specific exists) still returns it, so a
 * genuine wrapper-only payload keeps its original message.
 */
function acceptDetail(detail: string | null, requireSpecific: boolean): string | null {
	if (!detail) {
		return null;
	}
	if (requireSpecific && isGenericProviderErrorMessage(detail)) {
		return null;
	}
	return detail;
}

function readDetail(value: unknown, seen: Set<unknown>, depth: number, requireSpecific: boolean): string | null {
	if (value === null || value === undefined || depth > MAX_UNWRAP_DEPTH) {
		return null;
	}
	if (typeof value === "string") {
		// Some providers hand back the whole JSON body as the error message.
		const parsed = parseJsonPayload(value);
		if (parsed !== null) {
			const nested = readDetail(parsed, seen, depth + 1, requireSpecific);
			if (nested) {
				return nested;
			}
		}
		return acceptDetail(normalizeToOneLine(value), requireSpecific);
	}
	if (typeof value !== "object") {
		return null;
	}
	if (seen.has(value)) {
		return null;
	}
	seen.add(value);
	if (Array.isArray(value)) {
		return readArrayDetail(value, seen, depth, requireSpecific);
	}

	const record = value as UnknownRecord;
	for (const key of NESTED_PAYLOAD_KEYS) {
		const detail = readDetail(record[key], seen, depth + 1, requireSpecific);
		if (detail) {
			return detail;
		}
	}
	// A concrete message always loses to the upstream body it wraps, so unwrap
	// `metadata.raw` before falling back to `message`.
	const metadataDetail = readMetadataDetail(record, seen, depth, requireSpecific);
	if (metadataDetail) {
		return metadataDetail;
	}
	const detail = readDetail(record.detail, seen, depth + 1, requireSpecific);
	if (detail) {
		return detail;
	}
	const errorsDetail = readArrayDetail(
		Array.isArray(record.errors) ? record.errors : [],
		seen,
		depth,
		requireSpecific,
	);
	if (errorsDetail) {
		return errorsDetail;
	}
	const messageDetail = readDetail(record.message, seen, depth + 1, requireSpecific);
	if (messageDetail) {
		return messageDetail;
	}
	// Some bodies only carry a machine-readable code (`context_length_exceeded`),
	// which is still far more useful than the wrapper phrase above it.
	return readDetail(record.code, seen, depth + 1, requireSpecific);
}

/** Most specific, single-line message the payload can produce, or null. */
export function extractProviderErrorDetail(value: unknown): string | null {
	const specific = readDetail(value, new Set<unknown>(), 0, true);
	const detail = specific ?? readDetail(value, new Set<unknown>(), 0, false);
	return detail ? truncate(detail) : null;
}

/** True when `message` is one of the wrapper phrases that describes no real failure. */
export function isGenericProviderErrorMessage(message: string): boolean {
	const normalized = message.toLowerCase();
	return GENERIC_PROVIDER_ERROR_PATTERNS.some((pattern) => normalized.includes(pattern));
}

/**
 * Picks the message to show. The provider detail wins over a generic SDK
 * wrapper (or when it repeats the SDK message in a longer form); otherwise the
 * SDK message stays because it is usually more specific about the failure.
 */
export function preferProviderErrorDetail(
	sdkMessage: string | null | undefined,
	detail: string | null | undefined,
): string | null {
	const normalizedSdkMessage = typeof sdkMessage === "string" ? normalizeToOneLine(sdkMessage) : null;
	const normalizedDetail = typeof detail === "string" ? normalizeToOneLine(detail) : null;
	if (!normalizedDetail) {
		return normalizedSdkMessage;
	}
	if (!normalizedSdkMessage) {
		return truncate(normalizedDetail);
	}
	if (normalizedDetail === normalizedSdkMessage) {
		return normalizedSdkMessage;
	}
	if (normalizedDetail.includes(normalizedSdkMessage) || isGenericProviderErrorMessage(normalizedSdkMessage)) {
		return truncate(normalizedDetail);
	}
	return normalizedSdkMessage;
}
