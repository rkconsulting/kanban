// Message-level surgery for a conversation that no longer fits: middle-truncation of oversized
// values, by content block. Policy (which block, how much, in what order) belongs to
// `cline-history-compaction.ts`; this module only knows how to shorten one message without breaking
// its shape.
import type { ClineSdkPersistedMessage } from "./sdk-runtime-boundary";

type PersistedContentBlock = Exclude<ClineSdkPersistedMessage["content"], string>[number];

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
		if (block.type === "tool_result" && typeof block.content === "string") {
			const content = middleTruncate(block.content, headChars, tailChars);
			if (content === block.content) {
				return block;
			}
			changed = true;
			return { ...block, content };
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
