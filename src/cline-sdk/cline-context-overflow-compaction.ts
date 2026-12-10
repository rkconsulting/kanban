import { extractProviderErrorDetail, isGenericProviderErrorMessage } from "./cline-provider-error";
import type { ClineSdkPersistedMessage } from "./sdk-runtime-boundary";

/**
 * Temporary Kanban-side fallback for context overflow recovery.
 * TODO: remove this once SDK-side pluggable compaction policies are available and wired through Kanban.
 */
const CONTEXT_OVERFLOW_ERROR_PATTERNS = [
	/prompt is too long/i,
	/prompt is too long.*tokens?\s*>\s*\d+\s*maximum/i,
	/maximum prompt length/i,
	/input is too long/i,
	/context length exceeded/i,
	/context length.*exceeds/i,
	/maximum context length/i,
	/\bcontext\s*(?:length|window)\b/i,
	/\bcontext\s*(?:length|window)\b.*exceed/i,
	/\bmaximum\s*context\b/i,
	/context window.*(exceed|limit|too)/i,
	/(exceed|exceeds|exceeded).*context window/i,
	/input exceeds.*context window/i,
	/too many tokens/i,
	/\btoo\s*many\s*tokens?\b/i,
	/\b(?:input\s*)?tokens?\s*exceed/i,
	/maximum tokens.*exceeds.*model limit/i,
	/input length and max_tokens exceed context limit/i,
	/total number of tokens.*exceeds.*limit/i,
	/requested.*tokens.*exceeds.*limit/i,
	/requested input length.*exceeds.*maximum input length/i,
	/input token count exceeds.*maximum.*tokens? allowed/i,
	// OpenAI emits the machine-readable code `context_length_exceeded`, which has no spaces.
	/context[_\s]*length[_\s]*exceed/i,
	/reduce.*length.*messages.*completion/i,
	/tokens?\s*>\s*[\d,]+\s*(maximum|limit)/i,
	/input tokens?.*(exceed|exceeds).*(limit|maximum|context)/i,
];
const CONTEXT_COMPACTION_PREVIEW_CHARS = 300;

/**
 * The ceiling a provider states in its own rejection ("max_model_len=1048576",
 * `"context_length_limit":1048576`). Matching the *number* rather than treating the failure as
 * anonymous is what lets the board say "over the model limit" instead of only "retry".
 */
const CONTEXT_LIMIT_PATTERNS = [
	// `max_model_len=1048576`, `"context_length_limit":1048576`, `context_length_limit: 131072`
	/(?:max_model_len|context_length_limit|context[_ ]length[_ ]limit)["']?\s*[:=]\s*["']?(\d[\d,]*)/i,
	/(?:maximum\s+)?context\s+(?:length|window)(?:\s+size)?\s*(?:is|of|:)?\s*(\d[\d,]*)/i,
];

/** Token ceiling the provider named in a rejection body, or null when it named none. */
export function extractContextLimitTokens(detail: string | null | undefined): number | null {
	const text = typeof detail === "string" ? detail : "";
	for (const pattern of CONTEXT_LIMIT_PATTERNS) {
		const match = pattern.exec(text);
		const raw = match?.[1];
		if (!raw) {
			continue;
		}
		const parsed = Number.parseInt(raw.replaceAll(",", ""), 10);
		if (Number.isFinite(parsed) && parsed > 0) {
			return parsed;
		}
	}
	return null;
}

/**
 * How a context-overflow failure is being surfaced to the user.
 * - `retrying`: the session recovered and is compacting/retrying automatically.
 * - `terminal`: the turn gave up, so telling the user a retry is coming would be a lie.
 */
export type ContextOverflowMessageVariant = "retrying" | "terminal";

const CONTEXT_OVERFLOW_MESSAGES: Record<ContextOverflowMessageVariant, string> = {
	retrying:
		"Model context limit reached. Compacting the conversation to fit the model's context window, then retrying.",
	terminal:
		"Model context limit reached and the conversation could not be compacted enough to continue. " +
		"Start a new task, or lower the compaction aggressiveness or set a context window override in Settings.",
};

/** Matches a raw provider error string against known context-overflow patterns. */
export function isContextOverflowMessage(text: string): boolean {
	const normalized = text.trim();
	if (!normalized) {
		return false;
	}
	return CONTEXT_OVERFLOW_ERROR_PATTERNS.some((pattern) => pattern.test(normalized));
}

export function isContextOverflowError(error: unknown): boolean {
	// Providers often wrap the real body ("context_length_exceeded") in a generic
	// top-level message, so check the unwrapped detail before `Error.message`.
	// Plain strings stay rejected: only structured failures are inspected.
	if (typeof error === "object" && error !== null) {
		const detail = extractProviderErrorDetail(error);
		if (detail && isContextOverflowMessage(detail)) {
			return true;
		}
	}
	if (!(error instanceof Error)) {
		return false;
	}
	return isContextOverflowMessage(error.message);
}

/** User-facing message for context-overflow failures (never the raw provider text). */
export function formatContextOverflowMessage(variant: ContextOverflowMessageVariant = "terminal"): string {
	return CONTEXT_OVERFLOW_MESSAGES[variant];
}

/**
 * Same line, but keeps the provider's own wording when it is specific: a body that states
 * `max_model_len=1048576` explains *why* the request failed, which the generic sentence cannot.
 *
 * Only the **terminal** variant carries the detail. A recoverable overflow is compacting and
 * retrying, where the raw numbers are noise the user cannot act on and the friendly line is exact.
 * A bare wrapper (`Provider returned error`) is never echoed either.
 */
export function formatContextOverflowMessageWithDetail(
	detail: string | null | undefined,
	variant: ContextOverflowMessageVariant = "terminal",
): string {
	if (variant === "retrying") {
		return formatContextOverflowMessage(variant);
	}
	const specific = typeof detail === "string" ? detail.replace(/\s+/g, " ").trim() : "";
	if (!specific || isGenericProviderErrorMessage(specific)) {
		return formatContextOverflowMessage(variant);
	}
	return `${specific} — ${CONTEXT_OVERFLOW_MESSAGES[variant]}`;
}

function readMessagePreview(message: ClineSdkPersistedMessage): string {
	const rawText =
		typeof message.content === "string"
			? message.content
			: message.content
					.map((block) => {
						if (block.type === "text") {
							return block.text;
						}
						if (block.type === "file") {
							return block.path;
						}
						if (block.type === "tool_use") {
							return `${block.name} ${JSON.stringify(block.input)}`;
						}
						if (block.type === "tool_result") {
							return typeof block.content === "string" ? block.content : "[tool_result]";
						}
						if (block.type === "thinking") {
							return block.thinking;
						}
						if (block.type === "redacted_thinking") {
							return "[redacted_thinking]";
						}
						return "[image]";
					})
					.join(" ");

	const normalized = rawText.replace(/\s+/g, " ").trim();
	if (!normalized) {
		return "(empty)";
	}
	if (normalized.length <= CONTEXT_COMPACTION_PREVIEW_CHARS) {
		return normalized;
	}
	return `${normalized.slice(0, CONTEXT_COMPACTION_PREVIEW_CHARS)}...`;
}

function prependCompactionNotice(
	message: ClineSdkPersistedMessage,
	firstUserMessage: string,
): ClineSdkPersistedMessage {
	const note = `[Previous conversation history was removed due to context window limits. Infer prior actions from the current environment state. First user message from the removed history: ${firstUserMessage}]`;
	if (typeof message.content === "string") {
		return {
			...message,
			content: `${note}\n\n${message.content}`,
		};
	}
	return {
		...message,
		content: [{ type: "text", text: note }, ...message.content],
	};
}

export function compactPersistedMessagesForContextOverflow(
	messages: ClineSdkPersistedMessage[],
): ClineSdkPersistedMessage[] | null {
	if (messages.length < 2) {
		return null;
	}

	const firstUserMessage = messages.find((message) => message.role === "user");
	if (!firstUserMessage) {
		return null;
	}
	const firstUserMessagePreview = readMessagePreview(firstUserMessage);

	let retained = messages.slice(Math.floor(messages.length / 2));
	while (retained.length > 0 && retained[0]?.role !== "user") {
		retained = retained.slice(1);
	}
	if (retained.length === 0) {
		return null;
	}

	const rewrittenFirstMessage = prependCompactionNotice(retained[0], firstUserMessagePreview);
	const compactedMessages = [rewrittenFirstMessage, ...retained.slice(1)];
	if (compactedMessages.length >= messages.length) {
		return null;
	}
	return compactedMessages;
}
