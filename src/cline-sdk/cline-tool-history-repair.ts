// Repairs persisted Cline history that a tool call was cut out of.
//
// A turn that is stopped or killed while a tool is running leaves an assistant
// `tool_use` in the SDK session with no matching `tool_result`, because the
// result is only persisted once the tool returns. The AI SDK refuses that
// history outright when it builds the next request (`AI_MissingToolResultsError`,
// "Tool result is missing for tool call …"), so every later turn fails before a
// model call is made. Kanban cannot rewrite the stored session — the SDK exposes
// reads only — so the repair happens on the copy handed back to it.
//
// Moving a card to Done is the common source: it stops the turn and then deletes
// the worktree, and the card's restore rehydrates the poisoned history. A Pause,
// an image reply that interrupts, and a killed runtime produce the same shape.
import type { ClineSdkPersistedMessage } from "./sdk-runtime-boundary";

export interface ToolHistoryRepairResult {
	messages: ClineSdkPersistedMessage[];
	/** Tool calls dropped because no result was ever persisted for them. */
	discardedToolCallIds: string[];
}

/**
 * Provider errors that mean the history holds a tool call with no result. The AI
 * SDK produces this text itself while converting the prompt, so it never comes
 * from model output.
 */
const MISSING_TOOL_RESULTS_PATTERNS = [
	/tool results? (?:is|are) missing for tool calls?/i,
	/ai_missingtoolresultserror/i,
] as const;

const INTERRUPTED_TOOL_CALL_SUBJECT = (count: number): string => (count === 1 ? "a tool call" : `${count} tool calls`);

/** One line for a hand-off that dropped an unfinished call (restore, resume, cold start). */
export function formatInterruptedToolCallRepairNotice(count: number): string {
	const subject = INTERRUPTED_TOOL_CALL_SUBJECT(count);
	return `The previous turn was interrupted while ${subject} was still running, so its result was never recorded. Kanban removed the unfinished ${count === 1 ? "call" : "calls"} from the conversation; type a message to continue.`;
}

/** One line for a turn Kanban re-dispatched by itself after repairing the history. */
export function formatInterruptedToolCallRecoveryNotice(count: number): string {
	const subject = INTERRUPTED_TOOL_CALL_SUBJECT(count);
	return `The previous turn was interrupted while ${subject} was still running, so its result was never recorded. Kanban removed the unfinished ${count === 1 ? "call" : "calls"} from the conversation and resumed this request automatically.`;
}

/** True when `message` is the AI SDK's missing-tool-result failure. */
export function isMissingToolResultsErrorMessage(message: string | null | undefined): boolean {
	const normalized = message?.replace(/\s+/g, " ").trim();
	if (!normalized) {
		return false;
	}
	return MISSING_TOOL_RESULTS_PATTERNS.some((pattern) => pattern.test(normalized));
}

/**
 * Drops tool calls that never got a result, and results whose call is gone, from
 * a persisted history. Untouched messages are passed through as-is; a message
 * whose blocks were all dropped is removed (an empty content array is not a valid
 * model message either). The input is never mutated.
 */
export function repairDanglingToolCalls(messages: readonly ClineSdkPersistedMessage[]): ToolHistoryRepairResult {
	const toolCallIds = new Set<string>();
	const toolResultIds = new Set<string>();
	for (const message of messages) {
		if (typeof message.content === "string") {
			continue;
		}
		for (const block of message.content) {
			if (block.type === "tool_use") {
				toolCallIds.add(block.id);
			} else if (block.type === "tool_result") {
				toolResultIds.add(block.tool_use_id);
			}
		}
	}

	const unansweredToolCallIds = [...toolCallIds].filter((id) => !toolResultIds.has(id));
	const orphanedToolResultIds = [...toolResultIds].filter((id) => !toolCallIds.has(id));
	if (unansweredToolCallIds.length === 0 && orphanedToolResultIds.length === 0) {
		return { messages: [...messages], discardedToolCallIds: [] };
	}

	const unanswered = new Set(unansweredToolCallIds);
	const orphaned = new Set(orphanedToolResultIds);
	const repaired: ClineSdkPersistedMessage[] = [];
	for (const message of messages) {
		if (typeof message.content === "string") {
			repaired.push(message);
			continue;
		}
		const content = message.content.filter((block) => {
			if (block.type === "tool_use") {
				return !unanswered.has(block.id);
			}
			if (block.type === "tool_result") {
				return !orphaned.has(block.tool_use_id);
			}
			return true;
		});
		if (content.length === 0) {
			continue;
		}
		repaired.push(content.length === message.content.length ? message : { ...message, content });
	}

	return { messages: repaired, discardedToolCallIds: unansweredToolCallIds };
}
