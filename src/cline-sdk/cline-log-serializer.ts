// JSON-safe view of a log value.
//
// `JSON.stringify` renders an `Error` (and the AI SDK's `APICallError`, which is an
// `Error` subclass) as `{}`, so a log line whose whole point is the failure reads
// `"error":{}`. The SDK hands Kanban the only copy of the provider payload that still
// has a body, so that value has to survive serialization instead of collapsing.

import { redactSecretsIn } from "../security/secrets/secret-redaction";

const MAX_DEPTH = 4;

const ERROR_FIELDS = ["name", "message", "code", "statusCode", "responseBody", "data", "cause"] as const;

function isErrorLike(value: object): value is Record<string, unknown> {
	return value instanceof Error || typeof (value as { message?: unknown }).message === "string";
}

/**
 * Rewrites a value into something `JSON.stringify` can render without losing the
 * failure: errors keep their named fields, and cycles/depth are marked rather than
 * thrown on.
 */
export function toLoggableValue(value: unknown, seen: WeakSet<object> = new WeakSet(), depth = 0): unknown {
	if (value === null) {
		return null;
	}
	if (typeof value !== "object") {
		if (typeof value === "string") {
			// Credential shapes and every value the resolver has read are scrubbed here, at the one
			// seam all log payloads pass through, rather than at each call site.
			return redactSecretsIn(value);
		}
		return typeof value === "function" || typeof value === "symbol" ? String(value) : value;
	}
	if (depth >= MAX_DEPTH) {
		return "[depth]";
	}
	if (seen.has(value)) {
		return "[circular]";
	}
	seen.add(value);

	try {
		if (Array.isArray(value)) {
			return value.map((entry) => toLoggableValue(entry, seen, depth + 1));
		}
		if (isErrorLike(value)) {
			return serializeErrorLike(value, seen, depth);
		}
		return serializeRecord(value as Record<string, unknown>, seen, depth);
	} finally {
		seen.delete(value);
	}
}

function serializeErrorLike(error: Record<string, unknown>, seen: WeakSet<object>, depth: number): unknown {
	const serialized: Record<string, unknown> = {};
	for (const field of ERROR_FIELDS) {
		const fieldValue = error[field];
		if (fieldValue !== undefined) {
			serialized[field] = toLoggableValue(fieldValue, seen, depth + 1);
		}
	}
	// Everything the error carries beyond the named fields (SDK-specific extras) still
	// belongs in the line, but an error with nothing but name/message stays compact.
	const extras = Object.entries(error).filter(
		([key]) =>
			!(ERROR_FIELDS as readonly string[]).includes(key) &&
			typeof (error as Record<string, unknown>)[key] !== "function",
	);
	for (const [key, extraValue] of extras) {
		serialized[key] = toLoggableValue(extraValue, seen, depth + 1);
	}
	return serialized;
}

function serializeRecord(record: Record<string, unknown>, seen: WeakSet<object>, depth: number): unknown {
	const serialized: Record<string, unknown> = {};
	for (const [key, entryValue] of Object.entries(record)) {
		if (entryValue === undefined || typeof entryValue === "function") {
			continue;
		}
		serialized[key] = toLoggableValue(entryValue, seen, depth + 1);
	}
	return serialized;
}
