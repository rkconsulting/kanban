// Pure state helpers for native Cline sessions.
// This module owns the in-memory summary and message shape plus the low-level
// mutations shared by the event adapter and the message repository.
import type { RuntimeTaskChatToolProgress, RuntimeTaskImage, RuntimeTaskSessionSummary } from "../core/api-contract";
import type { RepeatSignature } from "../turn-guard/turn-guard-repeat";
import type { GenerationWindow } from "./cline-generation-rate";

const CLINE_USER_ATTENTION_TOOL_NAMES = new Set(["ask_followup_question", "plan_mode_respond"]);

/**
 * Detect credit-limit / insufficient-balance errors from an error message string.
 * Shared by the event adapter (for SDK agent events) and the session service (for
 * start/send failures) so the detection logic stays in one place.
 *
 * NOTE: This relies on string matching because the SDK does not yet expose a
 * structured error code for credit exhaustion. If the SDK adds one, prefer
 * checking that code and keep this as a fallback for older SDK versions.
 */
const CREDIT_LIMIT_PATTERNS = [
	"insufficient balance",
	"insufficient_credits",
	"insufficient credits",
	"credit limit",
	"credit_limit_exceeded",
	"credits exhausted",
	"out of credits",
	"no remaining credits",
	"402 payment required",
] as const;

export function isCreditLimitError(errorMessage: string | null): boolean {
	if (!errorMessage) {
		return false;
	}
	const normalized = errorMessage.toLowerCase();
	if (CREDIT_LIMIT_PATTERNS.some((pattern) => normalized.includes(pattern))) {
		return true;
	}
	return normalized.includes("402") && (normalized.includes("balance") || normalized.includes("credit"));
}

const WINDOWS_INVALID_SESSION_ID_CHARS = /[<>:"/\\|?*]/g;

export interface ClineTaskSessionEntry {
	summary: RuntimeTaskSessionSummary;
	messages: ClineTaskMessage[];
	activeAssistantMessageId: string | null;
	activeReasoningMessageId: string | null;
	toolMessageIdByToolCallId: Map<string, string>;
	toolInputByToolCallId: Map<string, unknown>;
	/**
	 * Tool calls whose row must never reach the transcript: a `task_land` call rejected before it
	 * did any work is a private round-trip with the model, not something the user should read.
	 */
	suppressedToolCallIds: Set<string>;
	/**
	 * Adapter-owned timing for the request in flight, used to measure output tokens/sec. Never
	 * persisted and never part of the summary: it is dropped when the turn settles, and a completed
	 * request resets it, so a stale bracket cannot inflate the next reading.
	 */
	generationWindow?: GenerationWindow;
	/**
	 * The signature of each recent tool call of the current turn (tool name + a hash of the whole
	 * input), for the repeat trigger of the turn guard. Adapter-owned and turn-scoped: a loop only
	 * ever exists inside one turn, and a turn that restarts must not inherit the previous turn's
	 * calls.
	 */
	recentToolSignatures?: RepeatSignature[];
}

export interface ClineTaskMessage {
	id: string;
	role: "user" | "assistant" | "system" | "tool" | "reasoning" | "status";
	content: string;
	images?: RuntimeTaskImage[];
	createdAt: number;
	meta?: {
		toolName?: string | null;
		hookEventName?: string | null;
		toolCallId?: string | null;
		streamType?: string | null;
		messageKind?: string | null;
		displayRole?: string | null;
		reason?: string | null;
		/** Live progress of a long tool call (the land), for the chat widget. */
		toolProgress?: RuntimeTaskChatToolProgress | null;
	} | null;
}

export function now(): number {
	return Date.now();
}

export function cloneSummary(summary: RuntimeTaskSessionSummary): RuntimeTaskSessionSummary {
	// Shallow on purpose: the nested readings (`outputRate`, `outputRateAverage`, `contextLimitHit`)
	// are only ever replaced whole, never mutated in place, so copying the references is safe.
	return {
		...summary,
		latestHookActivity: summary.latestHookActivity ? { ...summary.latestHookActivity } : null,
		latestTurnCheckpoint: summary.latestTurnCheckpoint ? { ...summary.latestTurnCheckpoint } : null,
		previousTurnCheckpoint: summary.previousTurnCheckpoint ? { ...summary.previousTurnCheckpoint } : null,
	};
}

export function cloneMessage(message: ClineTaskMessage): ClineTaskMessage {
	return {
		...message,
		images: message.images ? message.images.map((image) => ({ ...image })) : message.images,
		meta: message.meta ? { ...message.meta } : message.meta,
	};
}

export function createDefaultSummary(taskId: string): RuntimeTaskSessionSummary {
	return {
		taskId,
		state: "idle",
		mode: null,
		agentId: "cline",
		workspacePath: null,
		pid: null,
		startedAt: null,
		updatedAt: now(),
		lastOutputAt: null,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		warningMessage: null,
		contextTokens: null,
		contextWindowTokens: null,
		contextBudgetTokens: null,
		outputRate: null,
		outputRateAverage: null,
		usage: null,
		carriedCostUsd: null,
		autoContinueCount: 0,
		autoContinueCostUsd: null,
		reportedGitStatus: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
		agentTimeMs: 0,
		turnStartedAt: null,
		timeReportFinalizedAt: null,
	};
}

export function updateSummary(
	entry: ClineTaskSessionEntry,
	patch: Partial<RuntimeTaskSessionSummary>,
): RuntimeTaskSessionSummary {
	entry.summary = {
		...entry.summary,
		...patch,
		updatedAt: now(),
	};
	return cloneSummary(entry.summary);
}

/**
 * Combines independent one-line warnings (a repaired conversation, a rebuilt worktree, a failed
 * MCP load) instead of letting the newest replace the others. Identical lines are collapsed, so a
 * warning that is re-recorded for the same condition cannot stack.
 *
 * Two writers overlap: `startTaskSession` returns before its background start reports the start
 * warnings, while `runtime-api` records the worktree warning as soon as that call resolves. Either
 * order would silently drop the other notice if each simply overwrote `warningMessage`.
 */
export function joinSessionWarningMessages(...messages: Array<string | null | undefined>): string | null {
	const parts: string[] = [];
	for (const message of messages) {
		const normalized = message?.replace(/\s+/g, " ").trim();
		if (!normalized || parts.includes(normalized)) {
			continue;
		}
		parts.push(normalized);
	}
	return parts.length > 0 ? parts.join(" ") : null;
}

export function createMessage(
	taskId: string,
	role: ClineTaskMessage["role"],
	content: string,
	images?: RuntimeTaskImage[],
): ClineTaskMessage {
	return {
		id: `${taskId}-${now()}-${Math.random().toString(36).slice(2, 8)}`,
		role,
		content,
		images: images && images.length > 0 ? images.map((image) => ({ ...image })) : undefined,
		createdAt: now(),
	};
}

export function createMessageWithMeta(
	taskId: string,
	role: ClineTaskMessage["role"],
	content: string,
	meta: ClineTaskMessage["meta"],
	images?: RuntimeTaskImage[],
): ClineTaskMessage {
	return {
		...createMessage(taskId, role, content, images),
		meta,
	};
}

export function createSessionId(taskId: string): string {
	return `${toSessionIdTaskPrefix(taskId)}-${now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function buildSessionIdPrefix(taskId: string): string {
	return `${toSessionIdTaskPrefix(taskId)}-`;
}

function toSessionIdTaskPrefix(taskId: string): string {
	const normalized = taskId.replace(WINDOWS_INVALID_SESSION_ID_CHARS, "_").trim();
	return normalized.length > 0 ? normalized : "session";
}

export function isClineUserAttentionTool(toolName: string | null): boolean {
	if (!toolName) {
		return false;
	}
	return CLINE_USER_ATTENTION_TOOL_NAMES.has(toolName.trim().toLowerCase());
}

export function canReturnToRunning(reviewReason: RuntimeTaskSessionSummary["reviewReason"]): boolean {
	return reviewReason === "attention" || reviewReason === "hook" || reviewReason === "error";
}

export function latestAssistantMessageMatches(entry: ClineTaskSessionEntry, content: string): boolean {
	const latestAssistant = getLatestAssistantMessage(entry);
	if (!latestAssistant) {
		return false;
	}
	return latestAssistant.content.trim() === content.trim();
}

export function clearActiveTurnState(entry: ClineTaskSessionEntry): void {
	entry.activeAssistantMessageId = null;
	entry.activeReasoningMessageId = null;
	entry.toolMessageIdByToolCallId.clear();
	entry.toolInputByToolCallId.clear();
	entry.suppressedToolCallIds.clear();
	entry.generationWindow = undefined;
	entry.recentToolSignatures = undefined;
}

/**
 * Marks a tool call whose row must never reach the transcript.
 *
 * A `task_land` call with unusable arguments is answered to the model, not to the user: the tool
 * result is still delivered, the turn keeps going, and the transcript stays as if the call had not
 * happened. Recorded at `content_start` and released at `content_end`, because the row is created
 * by the start event.
 */
export function suppressToolCallMessage(entry: ClineTaskSessionEntry, toolCallId: string): void {
	entry.suppressedToolCallIds.add(toolCallId);
}

/** Releases a suppressed call, reporting whether this call was one (a marker spans one call). */
export function takeSuppressedToolCall(entry: ClineTaskSessionEntry, toolCallId: string): boolean {
	return entry.suppressedToolCallIds.delete(toolCallId);
}

/**
 * Empties the reply being streamed, for the case where the whole text turned out to be a
 * serialization (a tool call the provider rendered as prose) rather than something the agent said.
 * Leaving the fragment in place would show the user half a JSON object.
 */
export function clearActiveAssistantMessageContent(entry: ClineTaskSessionEntry): ClineTaskMessage | null {
	if (!entry.activeAssistantMessageId) {
		return null;
	}
	return updateMessageInEntry(entry, entry.activeAssistantMessageId, (currentMessage) => ({
		...currentMessage,
		content: "",
	}));
}

export function appendAssistantChunk(entry: ClineTaskSessionEntry, taskId: string, chunk: string): ClineTaskMessage {
	const existingMessageId = entry.activeAssistantMessageId;
	if (existingMessageId) {
		const updatedMessage = updateMessageInEntry(entry, existingMessageId, (currentMessage) => ({
			...currentMessage,
			content: `${currentMessage.content}${chunk}`,
		}));
		if (updatedMessage) {
			return updatedMessage;
		}
	}
	return createAssistantMessage(entry, taskId, chunk);
}

export function setOrCreateAssistantMessage(
	entry: ClineTaskSessionEntry,
	taskId: string,
	content: string,
): ClineTaskMessage | null {
	if (!entry.activeAssistantMessageId) {
		return null;
	}
	const updatedMessage = updateMessageInEntry(entry, entry.activeAssistantMessageId, (currentMessage) => ({
		...currentMessage,
		content,
	}));
	if (updatedMessage) {
		return updatedMessage;
	}
	return createAssistantMessage(entry, taskId, content);
}

export function appendReasoningChunk(entry: ClineTaskSessionEntry, taskId: string, chunk: string): ClineTaskMessage {
	const existingMessageId = entry.activeReasoningMessageId;
	if (existingMessageId) {
		const updatedMessage = updateMessageInEntry(entry, existingMessageId, (currentMessage) => ({
			...currentMessage,
			content: `${currentMessage.content}${chunk}`,
			meta: {
				...(currentMessage.meta ?? {}),
				hookEventName: "reasoning_delta",
				streamType: "reasoning",
			},
		}));
		if (updatedMessage) {
			return updatedMessage;
		}
	}
	return createReasoningMessage(entry, taskId, chunk, "reasoning_delta");
}

export function setOrCreateReasoningMessage(
	entry: ClineTaskSessionEntry,
	taskId: string,
	content: string,
): ClineTaskMessage | null {
	if (!entry.activeReasoningMessageId) {
		return null;
	}
	const updatedMessage = updateMessageInEntry(entry, entry.activeReasoningMessageId, (currentMessage) => ({
		...currentMessage,
		content,
		meta: {
			...(currentMessage.meta ?? {}),
			hookEventName: "reasoning_end",
			streamType: "reasoning",
		},
	}));
	if (updatedMessage) {
		return updatedMessage;
	}
	return createReasoningMessage(entry, taskId, content, "reasoning_end");
}

export function createAssistantMessage(
	entry: ClineTaskSessionEntry,
	taskId: string,
	content: string,
): ClineTaskMessage {
	const message = createMessage(taskId, "assistant", content);
	entry.messages.push(message);
	entry.activeAssistantMessageId = message.id;
	return message;
}

export function createReasoningMessage(
	entry: ClineTaskSessionEntry,
	taskId: string,
	content: string,
	hookEventName: string,
): ClineTaskMessage {
	const message = createMessageWithMeta(taskId, "reasoning", content, {
		hookEventName,
		streamType: "reasoning",
	});
	entry.messages.push(message);
	entry.activeReasoningMessageId = message.id;
	return message;
}

/**
 * Patch the live progress on an in-flight tool message.
 *
 * The land is a long tool call, so its widget needs a fact to tick on; the message itself is the
 * only thing the transcript already streams to the browser, which is why progress rides on it
 * instead of on a new broadcast channel.
 */
export function updateToolCallProgress(
	entry: ClineTaskSessionEntry,
	input: { toolCallId: string; progress: RuntimeTaskChatToolProgress },
): ClineTaskMessage | null {
	const messageId = entry.toolMessageIdByToolCallId.get(input.toolCallId);
	if (!messageId) {
		return null;
	}
	return updateMessageInEntry(entry, messageId, (currentMessage) => ({
		...currentMessage,
		meta: {
			...(currentMessage.meta ?? {}),
			toolCallId: input.toolCallId,
			toolProgress: input.progress,
		},
	}));
}

export function startToolCallMessage(
	entry: ClineTaskSessionEntry,
	taskId: string,
	input: {
		toolName: string | null;
		toolCallId: string | null;
		input: unknown;
	},
): ClineTaskMessage {
	const toolContent = buildToolCallContent({
		toolName: input.toolName,
		input: input.input,
	});
	const message = createMessageWithMeta(taskId, "tool", toolContent, {
		toolName: input.toolName,
		hookEventName: "tool_call_start",
		toolCallId: input.toolCallId,
		streamType: "tool",
	});
	entry.messages.push(message);
	if (input.toolCallId) {
		entry.toolMessageIdByToolCallId.set(input.toolCallId, message.id);
		entry.toolInputByToolCallId.set(input.toolCallId, input.input);
	}
	return message;
}

export function finishToolCallMessage(
	entry: ClineTaskSessionEntry,
	taskId: string,
	input: {
		toolName: string | null;
		toolCallId: string | null;
		output: unknown;
		error: string | null;
		durationMs: number | null;
	},
): ClineTaskMessage {
	const existingMessageId = input.toolCallId ? (entry.toolMessageIdByToolCallId.get(input.toolCallId) ?? null) : null;
	const toolInput = input.toolCallId ? entry.toolInputByToolCallId.get(input.toolCallId) : undefined;
	const content = buildToolCallContent({
		toolName: input.toolName,
		input: toolInput,
		output: input.output,
		error: input.error,
		durationMs: input.durationMs,
	});
	if (existingMessageId) {
		const updatedMessage = updateMessageInEntry(entry, existingMessageId, (currentMessage) => ({
			...currentMessage,
			content,
			meta: {
				...(currentMessage.meta ?? {}),
				toolName: input.toolName,
				hookEventName: "tool_call_end",
				toolCallId: input.toolCallId,
				streamType: "tool",
			},
		}));
		if (updatedMessage) {
			if (input.toolCallId) {
				entry.toolMessageIdByToolCallId.delete(input.toolCallId);
				entry.toolInputByToolCallId.delete(input.toolCallId);
			}
			return updatedMessage;
		}
	}
	const message = createMessageWithMeta(taskId, "tool", content, {
		toolName: input.toolName,
		hookEventName: "tool_call_end",
		toolCallId: input.toolCallId,
		streamType: "tool",
	});
	if (input.toolCallId) {
		entry.toolMessageIdByToolCallId.delete(input.toolCallId);
		entry.toolInputByToolCallId.delete(input.toolCallId);
	}
	entry.messages.push(message);
	return message;
}

function stringifyPayload(payload: unknown): string {
	if (payload === undefined || payload === null) {
		return "";
	}
	if (typeof payload === "string") {
		return payload;
	}
	try {
		return JSON.stringify(payload, null, 2);
	} catch {
		return String(payload);
	}
}

function buildToolCallContent(input: {
	toolName: string | null;
	input: unknown;
	output?: unknown;
	error?: string | null;
	durationMs?: number | null;
}): string {
	const lines: string[] = [];
	lines.push(`Tool: ${input.toolName ?? "unknown"}`);
	const inputText = stringifyPayload(input.input);
	if (inputText) {
		lines.push("Input:");
		lines.push(inputText);
	}
	if (input.error) {
		lines.push("Error:");
		lines.push(input.error);
	} else if (input.output !== undefined) {
		const outputText = stringifyPayload(input.output);
		if (outputText) {
			lines.push("Output:");
			lines.push(outputText);
		}
	}
	if (typeof input.durationMs === "number" && Number.isFinite(input.durationMs)) {
		lines.push(`Duration: ${Math.max(0, Math.round(input.durationMs))}ms`);
	}
	return lines.join("\n");
}

function updateMessageInEntry(
	entry: ClineTaskSessionEntry,
	messageId: string,
	updater: (currentMessage: ClineTaskMessage) => ClineTaskMessage,
): ClineTaskMessage | null {
	const messageIndex = entry.messages.findIndex((message) => message.id === messageId);
	if (messageIndex < 0) {
		return null;
	}
	const currentMessage = entry.messages[messageIndex];
	if (!currentMessage) {
		return null;
	}
	const nextMessage = updater(currentMessage);
	entry.messages[messageIndex] = nextMessage;
	return nextMessage;
}

function getLatestAssistantMessage(entry: ClineTaskSessionEntry): ClineTaskMessage | null {
	for (let index = entry.messages.length - 1; index >= 0; index -= 1) {
		const message = entry.messages[index];
		if (message?.role === "assistant") {
			return message;
		}
	}
	return null;
}
