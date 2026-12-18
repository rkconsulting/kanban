// Compacts a persisted Cline conversation so the next request fits the model's prompt budget.
//
// The policy is deliberately lossless where it matters and lossy where it does not:
//
//   1. **User messages are the spine of the task**, so none of them is dropped. Their bodies are only
//      middle-truncated as the very last resort, and the first one (the original request) never.
//   2. **Assistant prose is dropped first**, oldest first. A task's plan lives in `IMPLEMENT.md` /
//      `TODO.md`, and the agent can re-read the environment; the prose itself is the cheapest loss.
//   3. **Tool output is middle-truncated** (head + tail kept, the middle elided) — the bulk of a
//      long-running conversation is usually one enormous `read_files` or command result, which no
//      amount of dropping whole messages can shrink.
//   4. **Whole tool exchanges are dropped** next (the assistant `tool_use` *and* its result, oldest
//      first). Dropping one side would leave the orphan the AI SDK refuses.
//
// Every stage is oldest-first, and the newest exchange stays verbatim until nothing else is left.
import { prependMessageNotice, readToolResultPayloadText, shrinkMessage } from "./cline-message-truncation";
import type { ClineSdkPersistedMessage } from "./sdk-runtime-boundary";

export interface CompactForContextOverflowOptions {
	/**
	 * Keep condensing until the conversation estimates at or below this many tokens. Omitted, the
	 * function removes exactly one older half — the historical behaviour, kept for the reactive
	 * overflow retry which has no budget to aim at.
	 */
	maxRetainedTokens?: number;
	/**
	 * The prompt size the provider measured for this conversation, when one is known.
	 *
	 * This is the only honest token count we ever get: the char-based estimate below under-reads
	 * JSON/code-heavy tool output by roughly half (a 1.9 M-character conversation measured 909 k
	 * tokens, an estimate of 433 k). When a measurement exists it calibrates the yardstick, so
	 * `maxRetainedTokens` is compared in *measured* space instead of trusting the estimate.
	 */
	measuredPromptTokens?: number | null;
	/**
	 * Compact even if the estimate says the conversation already fits. The caller sets it when it
	 * has a reason the estimate cannot see: the user asked for a compaction, or the provider just
	 * rejected a request for context size.
	 */
	force?: boolean;
}

export interface ContextCompactionReport {
	messages: ClineSdkPersistedMessage[];
	/** Our own chars/4 estimate, before and after — the figures the log line reports. */
	estimateBefore: number;
	estimateAfter: number;
	/** Measured ÷ estimated, i.e. how much the provider charged beyond our yardstick (1 = as-is). */
	estimateScale: number;
	/** How many ladder stages actually changed something. */
	stagesApplied: number;
	/** The result reached `maxRetainedTokens` (in measured space). False means best effort. */
	targetMet: boolean;
}

const PREVIEW_CHARS = 300;
/** Tool output usually carries its meaning at both ends: the command/path, and the error or exit. */
const TOOL_RESULT_HEAD_CHARS = 1_200;
const TOOL_RESULT_TAIL_CHARS = 400;
const TOOL_RESULT_HARD_HEAD_CHARS = 400;
const TOOL_RESULT_HARD_TAIL_CHARS = 120;
const USER_MESSAGE_HEAD_CHARS = 1_000;
const USER_MESSAGE_TAIL_CHARS = 300;
/**
 * Everything before the newest user instruction may be condensed; the current turn stays readable.
 * A tail of N messages would be both too blunt (a five-message conversation could not be compacted
 * at all) and too generous (a long tool loop after the instruction is not the instruction).
 */
function resolveKeepFrom(messages: ClineSdkPersistedMessage[]): number {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (message?.role === "user" && !isToolResultOnly(message)) {
			return index;
		}
	}
	return 0;
}

const COMPACTION_NOTICE =
	"[Earlier turns were condensed to fit the model's context window: older assistant replies were dropped and long tool output was truncated. " +
	"Re-read a file or re-run a command if you need the detail again. A task's plan is normally recorded in IMPLEMENT.md / TODO.md.]";

/**
 * The SDK's own yardstick for a conversation: one token per four characters of message content.
 *
 * It reads *only* the messages — the system prompt and the tool schemas are counted by the provider
 * but never by this estimate — so it under-reads the real prompt. That is exactly why it cannot be
 * the trigger for compaction; it is used here only to decide how much of a conversation to keep.
 */
export function estimateConversationTokens(messages: readonly ClineSdkPersistedMessage[]): number {
	return messages.reduce((total, message) => total + Math.ceil(readMessageText(message).length / 4), 0);
}

function readMessageText(message: ClineSdkPersistedMessage): string {
	return typeof message.content === "string" ? message.content : message.content.map(readContentBlockText).join(" ");
}

/**
 * Everything a block contributes to the prompt, counted the way the truncation stages shorten it.
 *
 * A file block's *content* is a whole file, and a tool result's payload may be an array of plain
 * objects; reading only `path` or only string content made both the largest shapes free.
 */
function readContentBlockText(block: Exclude<ClineSdkPersistedMessage["content"], string>[number]): string {
	switch (block.type) {
		case "text":
			return block.text;
		case "file":
			return `${block.path} ${block.content}`;
		case "tool_use":
			return `${block.name} ${JSON.stringify(block.input)}`;
		case "tool_result":
			return readToolResultPayloadText(block.content);
		case "thinking":
			return block.thinking;
		case "redacted_thinking":
			return "[redacted_thinking]";
		default:
			return "[image]";
	}
}

function readMessagePreview(message: ClineSdkPersistedMessage): string {
	const normalized = readMessageText(message).replace(/\s+/g, " ").trim();
	if (!normalized) {
		return "(empty)";
	}
	if (normalized.length <= PREVIEW_CHARS) {
		return normalized;
	}
	return `${normalized.slice(0, PREVIEW_CHARS)}...`;
}

/** The SDK models a tool result as a `user` message; that is not an instruction and may be dropped. */
function isToolResultOnly(message: ClineSdkPersistedMessage): boolean {
	return (
		message.role === "user" &&
		Array.isArray(message.content) &&
		message.content.length > 0 &&
		message.content.every((block) => block.type === "tool_result")
	);
}

function toolUseIdsOf(message: ClineSdkPersistedMessage): string[] {
	if (!Array.isArray(message.content)) {
		return [];
	}
	return message.content.flatMap((block) => (block.type === "tool_use" ? [block.id] : []));
}

function toolResultIdsOf(message: ClineSdkPersistedMessage): string[] {
	if (!Array.isArray(message.content)) {
		return [];
	}
	return message.content.flatMap((block) => (block.type === "tool_result" ? [block.tool_use_id] : []));
}

function hasToolUse(message: ClineSdkPersistedMessage): boolean {
	return toolUseIdsOf(message).length > 0;
}

function hasFilePayload(message: ClineSdkPersistedMessage): boolean {
	return Array.isArray(message.content) && message.content.some((block) => block.type === "file");
}

interface CompactionStageResult {
	messages: ClineSdkPersistedMessage[];
	changed: boolean;
}

/** Stage 1: drop assistant prose, oldest first. The plan itself lives in `IMPLEMENT.md` / `TODO.md`. */
function dropAssistantProse(messages: ClineSdkPersistedMessage[]): CompactionStageResult {
	const keepFrom = resolveKeepFrom(messages);
	let changed = false;
	const next = messages.filter((message, index) => {
		if (index >= keepFrom || message.role !== "assistant" || hasToolUse(message)) {
			return true;
		}
		changed = true;
		return false;
	});
	return { messages: next, changed };
}

/** Stage 2: middle-truncate tool output (and file payloads), oldest first. */
function truncateToolOutput(
	messages: ClineSdkPersistedMessage[],
	headChars: number,
	tailChars: number,
): CompactionStageResult {
	let changed = false;
	const next = messages.map((message) => {
		if (!isToolResultOnly(message) && !hasFilePayload(message)) {
			return message;
		}
		const shrunk = shrinkMessage(message, headChars, tailChars);
		changed = changed || shrunk.changed;
		return shrunk.message;
	});
	return { messages: next, changed };
}

/**
 * Stage 3: drop a whole tool exchange — the assistant `tool_use` *and* every result answering it.
 *
 * The two sides are inseparable: the AI SDK refuses a `tool_result` whose call is gone, so this drops
 * them together rather than letting `repairDanglingToolCalls` clean up after a half-removal.
 */
function dropToolExchanges(messages: ClineSdkPersistedMessage[]): CompactionStageResult {
	const keepFrom = resolveKeepFrom(messages);
	const droppedCallIds = new Set<string>();
	let changed = false;
	const next: ClineSdkPersistedMessage[] = [];

	for (const [index, message] of messages.entries()) {
		if (index < keepFrom && message.role === "assistant" && hasToolUse(message)) {
			for (const id of toolUseIdsOf(message)) {
				droppedCallIds.add(id);
			}
			changed = true;
			continue;
		}
		if (droppedCallIds.size === 0 || !toolResultIdsOf(message).some((id) => droppedCallIds.has(id))) {
			next.push(message);
			continue;
		}
		// A mixed message keeps its prose; only the orphaned result blocks go.
		const remaining = Array.isArray(message.content)
			? message.content.filter((block) => block.type !== "tool_result" || !droppedCallIds.has(block.tool_use_id))
			: message.content;
		const hasContent = typeof remaining === "string" ? remaining.trim().length > 0 : remaining.length > 0;
		changed = true;
		if (hasContent) {
			next.push({ ...message, content: remaining });
		}
	}
	return { messages: next, changed };
}

/** Stage 4: middle-truncate older user bodies. The first request and the newest turn stay intact. */
function truncateOlderUserMessages(messages: ClineSdkPersistedMessage[]): CompactionStageResult {
	const keepFrom = resolveKeepFrom(messages);
	let firstInstructionSeen = false;
	let changed = false;
	const next = messages.map((message, index) => {
		if (message.role !== "user" || isToolResultOnly(message)) {
			return message;
		}
		if (!firstInstructionSeen) {
			firstInstructionSeen = true;
			return message;
		}
		if (index >= keepFrom) {
			return message;
		}
		const shrunk = shrinkMessage(message, USER_MESSAGE_HEAD_CHARS, USER_MESSAGE_TAIL_CHARS);
		changed = changed || shrunk.changed;
		return shrunk.message;
	});
	return { messages: next, changed };
}

function indexOfFirstInstruction(messages: ClineSdkPersistedMessage[]): number {
	return messages.findIndex((message) => message.role === "user" && !isToolResultOnly(message));
}

/**
 * One half of the conversation, oldest half gone — the pre-budget behaviour, still used when no
 * prompt budget is known (compaction disabled, or a model the catalog cannot describe).
 */
function dropOlderHalf(messages: ClineSdkPersistedMessage[]): ClineSdkPersistedMessage[] | null {
	let keepFrom = Math.floor(messages.length / 2);
	while (keepFrom < messages.length) {
		const candidate = messages.slice(keepFrom);
		if (candidate.length === 0) {
			return null;
		}
		if (candidate[0]?.role === "user") {
			const firstUserMessage = messages.find((message) => message.role === "user");
			const notice = `[Previous conversation history was removed due to context window limits. Infer prior actions from the current environment state. First user message from the removed history: ${
				firstUserMessage ? readMessagePreview(firstUserMessage) : "(none)"
			}]`;
			const rewritten = prependMessageNotice(candidate, 0, notice);
			return rewritten.length < messages.length ? rewritten : null;
		}
		keepFrom += 1;
	}
	return null;
}

function readPositiveTokenCount(value: number | null | undefined): number | null {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
}

/** A measured/estimated ratio outside this band is not a tokenizer: it is a bad measurement. */
const MIN_ESTIMATE_SCALE = 0.25;
const MAX_ESTIMATE_SCALE = 10;

function clampEstimateScale(scale: number): number {
	return Math.min(MAX_ESTIMATE_SCALE, Math.max(MIN_ESTIMATE_SCALE, scale));
}

/**
 * A compacted conversation, or `null` when there is genuinely nothing this policy may change.
 *
 * Applied in order, stopping as soon as the target is met: drop assistant prose → truncate tool
 * output → drop whole tool exchanges → truncate older user bodies. The result always keeps every
 * user instruction and the newest exchange, and never leaves a `tool_result` without its call.
 *
 * **The measurement decides, the estimate only guides.** `chars / 4` reads JSON/code-heavy tool
 * output at roughly half its real cost (a 1.9 M-character conversation measured 909 k tokens), so
 * when the caller passes `measuredPromptTokens` the estimate is scaled by the ratio the provider
 * just demonstrated. Without that, the "already short enough" early return refused to compact a
 * conversation that was measurably over its budget — which is the bug this whole path exists for.
 */
export function compactPersistedMessagesForContextOverflow(
	messages: ClineSdkPersistedMessage[],
	options: CompactForContextOverflowOptions = {},
): ContextCompactionReport | null {
	if (messages.length < 2 || indexOfFirstInstruction(messages) < 0) {
		return null;
	}
	const estimateBefore = estimateConversationTokens(messages);
	const measured = readPositiveTokenCount(options.measuredPromptTokens);
	const estimateScale = measured === null || estimateBefore <= 0 ? 1 : clampEstimateScale(measured / estimateBefore);
	const target = options.maxRetainedTokens;

	if (target === undefined || !Number.isFinite(target) || target <= 0) {
		const dropped = dropOlderHalf(messages);
		if (!dropped) {
			return null;
		}
		return {
			messages: dropped,
			estimateBefore,
			estimateAfter: estimateConversationTokens(dropped),
			estimateScale,
			stagesApplied: 1,
			targetMet: true,
		};
	}

	// The caller told us to act (a click, a provider rejection, or a measurement past the trigger),
	// so the estimate may not overrule it. Only the estimate's own view may stop a compaction nobody
	// asked for.
	const callerDecided = measured !== null || options.force === true;
	const targetInEstimateSpace = Math.max(1, Math.floor(target / estimateScale));
	if (!callerDecided && estimateBefore <= targetInEstimateSpace) {
		return null;
	}

	let working = messages.slice();
	let changed = false;
	let stagesApplied = 0;
	const apply = (stage: CompactionStageResult): boolean => {
		working = stage.messages;
		if (stage.changed) {
			stagesApplied += 1;
		}
		changed = changed || stage.changed;
		return estimateConversationTokens(working) <= targetInEstimateSpace;
	};

	const stages = [
		() => dropAssistantProse(working),
		() => truncateToolOutput(working, TOOL_RESULT_HEAD_CHARS, TOOL_RESULT_TAIL_CHARS),
		() => truncateToolOutput(working, TOOL_RESULT_HARD_HEAD_CHARS, TOOL_RESULT_HARD_TAIL_CHARS),
		() => dropToolExchanges(working),
		() => truncateOlderUserMessages(working),
	];
	let targetMet = false;
	for (const stage of stages) {
		targetMet = apply(stage());
		if (targetMet) {
			break;
		}
	}
	if (!changed) {
		return null;
	}

	const noticeIndex = Math.max(0, indexOfFirstInstruction(working));
	const compacted = prependMessageNotice(working, noticeIndex, COMPACTION_NOTICE);
	return {
		messages: compacted,
		estimateBefore,
		estimateAfter: estimateConversationTokens(compacted),
		estimateScale,
		stagesApplied,
		targetMet,
	};
}
