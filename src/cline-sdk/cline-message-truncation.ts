// Message-level surgery for a conversation that no longer fits: middle-truncation of oversized
// values, by content block. Policy (which block, how much, in what order) belongs to
// `cline-history-compaction.ts`; this module only knows how to shorten one message without breaking
// its shape.
import type { ClineSdkPersistedMessage } from "./sdk-runtime-boundary";

type PersistedContentBlock = Exclude<ClineSdkPersistedMessage["content"], string>[number];

/**
 * Fields that carry a tool payload's text. Cline's own tools store their output as plain objects
 * (`[{ query, result }]`) rather than as `TextContent`, so the key — not the block `type` — is what
 * identifies what may be shortened. `data` (base64 images) and `path` are never touched.
 */
const TEXT_PAYLOAD_KEYS = new Set(["text", "content", "result", "output", "stdout", "stderr", "thinking", "diff"]);

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

/**
 * The text a tool result carries, whatever shape its parts are.
 *
 * One reader for both counting and shrinking: when they disagreed, an array payload was counted as
 * one token (`"[tool_result]"`) *and* skipped by truncation, so the biggest part of a long
 * conversation was invisible to compaction twice over.
 */
export function readToolResultPayloadText(content: string | readonly unknown[]): string {
	if (typeof content === "string") {
		return content;
	}
	return content.map(readPayloadPartText).join(" ");
}

function readPayloadPartText(part: unknown): string {
	if (typeof part === "string") {
		return part;
	}
	if (!isRecord(part)) {
		return "";
	}
	const named = Object.entries(part)
		.filter(([key]) => TEXT_PAYLOAD_KEYS.has(key))
		.map(([, value]) => (typeof value === "string" ? value : ""))
		.join(" ");
	if (named.trim().length > 0) {
		return named;
	}
	// An unrecognised part is still part of the prompt, so count every string it carries.
	return Object.values(part)
		.filter((value): value is string => typeof value === "string")
		.join(" ");
}

/**
 * Middle-truncates each long text field of each part in place, keeping the part's shape.
 *
 * Rebuilding these parts as `TextContent` would change what the model reads, and serialising them
 * would lose the keys a later turn depends on, so only the long string values are replaced.
 */
function shrinkToolResultContentParts(
	parts: readonly unknown[],
	headChars: number,
	tailChars: number,
): { parts: readonly unknown[]; changed: boolean } {
	let changed = false;
	const next = parts.map((part) => {
		if (typeof part === "string") {
			const text = middleTruncate(part, headChars, tailChars);
			if (text === part) {
				return part;
			}
			changed = true;
			return text;
		}
		if (!isRecord(part)) {
			return part;
		}
		let partChanged = false;
		const nextRecord: Record<string, unknown> = { ...part };
		for (const key of TEXT_PAYLOAD_KEYS) {
			const value = part[key];
			if (typeof value !== "string") {
				continue;
			}
			const text = middleTruncate(value, headChars, tailChars);
			if (text === value) {
				continue;
			}
			nextRecord[key] = text;
			partChanged = true;
		}
		if (!partChanged) {
			return part;
		}
		changed = true;
		return nextRecord;
	});
	return { parts: changed ? next : parts, changed };
}

/** Keeps the head and the tail of one oversized value and elides the middle with a marker. */
export function middleTruncate(text: string, headChars: number, tailChars: number): string {
	if (text.length <= headChars + tailChars + 80) {
		return text;
	}
	const head = text.slice(0, headChars);
	const tail = text.slice(text.length - tailChars);
	return `${head}\n… [${text.length - head.length - tail.length} characters truncated] …\n${tail}`;
}

function shrinkBlocks(
	blocks: PersistedContentBlock[],
	headChars: number,
	tailChars: number,
): { blocks: PersistedContentBlock[]; changed: boolean } {
	let changed = false;
	const next = blocks.map((block) => {
		if (block.type === "text") {
			const text = middleTruncate(block.text, headChars, tailChars);
			if (text === block.text) {
				return block;
			}
			changed = true;
			return { ...block, text };
		}
		if (block.type === "thinking") {
			const thinking = middleTruncate(block.thinking, headChars, tailChars);
			if (thinking === block.thinking) {
				return block;
			}
			changed = true;
			return { ...block, thinking };
		}
		if (block.type === "file") {
			const content = middleTruncate(block.content, headChars, tailChars);
			if (content === block.content) {
				return block;
			}
			changed = true;
			return { ...block, content };
		}
		if (block.type === "tool_result") {
			if (typeof block.content === "string") {
				const content = middleTruncate(block.content, headChars, tailChars);
				if (content === block.content) {
					return block;
				}
				changed = true;
				return { ...block, content };
			}
			if (!Array.isArray(block.content)) {
				return block;
			}
			// Cline's tool results are arrays of plain objects (`[{ query, result }]`), which no
			// `block.type` check can see into — this is where the bulk of a long task lives.
			const { parts, changed: partsChanged } = shrinkToolResultContentParts(block.content, headChars, tailChars);
			if (!partsChanged) {
				return block;
			}
			changed = true;
			return { ...block, content: parts as unknown as typeof block.content };
		}
		return block;
	});
	return { blocks: changed ? next : blocks, changed };
}

export function shrinkMessage(
	message: ClineSdkPersistedMessage,
	headChars: number,
	tailChars: number,
): { message: ClineSdkPersistedMessage; changed: boolean } {
	if (typeof message.content === "string") {
		const content = middleTruncate(message.content, headChars, tailChars);
		return content === message.content
			? { message, changed: false }
			: { message: { ...message, content }, changed: true };
	}
	const { blocks, changed } = shrinkBlocks(message.content, headChars, tailChars);
	return changed ? { message: { ...message, content: blocks }, changed } : { message, changed: false };
}

export function prependMessageNotice(
	messages: ClineSdkPersistedMessage[],
	index: number,
	notice: string,
): ClineSdkPersistedMessage[] {
	const target = messages[index];
	if (!target) {
		return messages;
	}
	const next = messages.slice();
	next[index] =
		typeof target.content === "string"
			? { ...target, content: `${notice}\n\n${target.content}` }
			: { ...target, content: [{ type: "text", text: notice }, ...target.content] };
	return next;
}
