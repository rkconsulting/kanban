// Stores the Kanban-side view of native Cline chat state.
// It combines live in-memory updates with hydration from persisted SDK
// session artifacts so the rest of the backend can read one repository shape.
import {
	type AutoContinueDeliveryUpdate,
	type AutoContinueRecord,
	buildAutoContinueDeliveryPatch,
	buildAutoContinueSummaryPatch,
	buildAutoContinueSuppressionPatch,
} from "../auto-continue/auto-continue-record";
import type {
	RuntimeTaskImage,
	RuntimeTaskLastLand,
	RuntimeTaskReview,
	RuntimeTaskSessionSummary,
	RuntimeTaskTurnCheckpoint,
} from "../core/api-contract";
import type { ClinePersistedTaskSessionSnapshot } from "./cline-session-runtime";
import {
	type ClineTaskMessage,
	type ClineTaskSessionEntry,
	cloneMessage,
	cloneSummary,
	createDefaultSummary,
	createMessage,
	createMessageWithMeta,
	finishToolCallMessage,
	startToolCallMessage,
	suppressToolCallMessage,
	takeSuppressedToolCall,
	updateSummary,
} from "./cline-session-state";
import { shouldWriteAssistantText } from "./cline-text-noise";
import type { ClineSdkPersistedMessage } from "./sdk-runtime-boundary";
import { readTaskLandInputRejection, TASK_LAND_TOOL_NAME } from "./task-land-tool-input";

// Keep memory bounded for now. Older messages remain in the SDK session
// artifacts and are reloaded on demand; a future per-project auto-memory layer
// should capture anything discarded here.
const MAX_HYDRATED_TASK_MESSAGES = 8;
const MAX_RETAINED_ENTRY_MESSAGES = 400;

export interface ClineMessageRepository {
	onSummary(listener: (summary: RuntimeTaskSessionSummary) => void): () => void;
	onMessage(listener: (taskId: string, message: ClineTaskMessage) => void): () => void;
	setTaskEntry(taskId: string, entry: ClineTaskSessionEntry): void;
	clearHydratedTaskMessages(taskId: string): void;
	getTaskEntry(taskId: string): ClineTaskSessionEntry | null;
	getSummary(taskId: string): RuntimeTaskSessionSummary | null;
	listSummaries(): RuntimeTaskSessionSummary[];
	listMessages(taskId: string): ClineTaskMessage[];
	hydrateTaskMessages(
		taskId: string,
		loadPersistedSession: () => Promise<ClinePersistedTaskSessionSnapshot | null>,
	): Promise<ClineTaskMessage[]>;
	emitSummary(summary: RuntimeTaskSessionSummary): void;
	emitMessage(taskId: string, message: ClineTaskMessage): void;
	applyTurnCheckpoint(taskId: string, checkpoint: RuntimeTaskTurnCheckpoint): RuntimeTaskSessionSummary | null;
	/** Records one auto-continue decision (a nudge or a deliberate stop) against the task summary. */
	recordAutoContinueDecision(taskId: string, record: AutoContinueRecord): RuntimeTaskSessionSummary | null;
	/** Records whether the nudge actually reached the session. */
	markAutoContinueDelivery(taskId: string, update: AutoContinueDeliveryUpdate): RuntimeTaskSessionSummary | null;
	/** The user's per-task "don't nudge this card again" switch. */
	setAutoContinueDisabled(taskId: string, disabled: boolean): RuntimeTaskSessionSummary | null;
	/**
	 * Stamps (or clears) when the composer's queued turn was armed. The message itself lives in
	 * `src/queued-turn/queued-turn-store.ts`; the summary carries the marker every surface renders.
	 */
	setQueuedTurnAt(taskId: string, armedAt: number | null): RuntimeTaskSessionSummary | null;
	/** The last land Kanban observed, so the card's checks survive a summary rebuild. */
	setLastLand(taskId: string, land: RuntimeTaskLastLand): RuntimeTaskSessionSummary | null;
	/** The review of the last landed commit. */
	setLastAutoReview(taskId: string, review: RuntimeTaskReview): RuntimeTaskSessionSummary | null;
	dispose(): void;
}

export interface InMemoryClineMessageRepositoryOptions {
	/** Called with messages about to be dropped from the in-memory window (archived for memory). */
	onDiscard?: (taskId: string, messages: ReadonlyArray<ClineTaskMessage>) => void;
	/**
	 * Called once per finished agent turn. This is the archive's high-volume-free
	 * feed: the discard callback above only fires past 400 retained messages,
	 * which a normal task never reaches.
	 */
	onTurnFinished?: (taskId: string, summary: RuntimeTaskSessionSummary) => void;
}

/**
 * The SDK reports a run ending more than once (`run-finished` and then `done`),
 * and both carry `hookEventName: "agent_end"`. The same completion text within
 * this window is one turn, not two.
 */
const TURN_FINISHED_DEDUPE_MS = 5000;

// Own the in-memory task entries plus summary and message fanout, so future SDK-backed hydration can slot in behind one boundary.
export class InMemoryClineMessageRepository implements ClineMessageRepository {
	private readonly entries = new Map<string, ClineTaskSessionEntry>();
	private readonly hydratedMessagesByTaskId = new Map<string, ClineTaskMessage[]>();
	private readonly summaryListeners = new Set<(summary: RuntimeTaskSessionSummary) => void>();
	private readonly messageListeners = new Set<(taskId: string, message: ClineTaskMessage) => void>();
	private readonly onDiscard: InMemoryClineMessageRepositoryOptions["onDiscard"];
	private readonly onTurnFinished: InMemoryClineMessageRepositoryOptions["onTurnFinished"];
	private readonly lastTurnFinishedByTaskId = new Map<string, { finalMessage: string; at: number }>();

	constructor(options: InMemoryClineMessageRepositoryOptions = {}) {
		this.onDiscard = options.onDiscard;
		this.onTurnFinished = options.onTurnFinished;
	}

	onSummary(listener: (summary: RuntimeTaskSessionSummary) => void): () => void {
		this.summaryListeners.add(listener);
		return () => {
			this.summaryListeners.delete(listener);
		};
	}

	onMessage(listener: (taskId: string, message: ClineTaskMessage) => void): () => void {
		this.messageListeners.add(listener);
		return () => {
			this.messageListeners.delete(listener);
		};
	}

	setTaskEntry(taskId: string, entry: ClineTaskSessionEntry): void {
		this.entries.set(taskId, entry);
		this.hydratedMessagesByTaskId.delete(taskId);
	}

	clearHydratedTaskMessages(taskId: string): void {
		this.hydratedMessagesByTaskId.delete(taskId);
	}

	getTaskEntry(taskId: string): ClineTaskSessionEntry | null {
		return this.entries.get(taskId) ?? null;
	}

	getSummary(taskId: string): RuntimeTaskSessionSummary | null {
		const entry = this.entries.get(taskId);
		return entry ? cloneSummary(entry.summary) : null;
	}

	listSummaries(): RuntimeTaskSessionSummary[] {
		return Array.from(this.entries.values()).map((entry) => cloneSummary(entry.summary));
	}

	listMessages(taskId: string): ClineTaskMessage[] {
		const entry = this.entries.get(taskId);
		if (entry) {
			return entry.messages.map((message) => cloneMessage(message));
		}
		const hydratedMessages = this.hydratedMessagesByTaskId.get(taskId);
		return hydratedMessages ? hydratedMessages.map((message) => cloneMessage(message)) : [];
	}

	async hydrateTaskMessages(
		taskId: string,
		loadPersistedSession: () => Promise<ClinePersistedTaskSessionSnapshot | null>,
	): Promise<ClineTaskMessage[]> {
		const liveEntry = this.entries.get(taskId);
		if (liveEntry) {
			return liveEntry.messages.map((message) => cloneMessage(message));
		}
		const cachedMessages = this.getCachedHydratedMessages(taskId);
		if (cachedMessages) {
			return cachedMessages.map((message) => cloneMessage(message));
		}
		const persistedSession = await loadPersistedSession();
		if (!persistedSession) {
			return [];
		}
		const hydratedMessages = hydratePersistedSessionMessages(taskId, persistedSession.messages);
		this.setCachedHydratedMessages(taskId, hydratedMessages);
		return hydratedMessages.map((message) => cloneMessage(message));
	}

	emitSummary(summary: RuntimeTaskSessionSummary): void {
		const entry = this.entries.get(summary.taskId);
		if (entry && summary.state !== "running" && entry.messages.length > MAX_RETAINED_ENTRY_MESSAGES) {
			const discarded = entry.messages.splice(0, entry.messages.length - MAX_RETAINED_ENTRY_MESSAGES);
			if (discarded.length > 0) {
				this.onDiscard?.(
					summary.taskId,
					discarded.map((message) => cloneMessage(message)),
				);
			}
		}
		this.observeTurnFinished(summary);
		const snapshot = cloneSummary(summary);
		for (const listener of this.summaryListeners) {
			listener(snapshot);
		}
	}

	/**
	 * One callback per finished turn.
	 *
	 * The adapter stamps every turn end with `hookEventName: "agent_end"`, while
	 * the mid-turn `awaiting_review` a user-attention tool produces carries none,
	 * so this is the turn boundary and `state` is not. The SDK also reports a run
	 * ending twice (`run-finished`, then `done`), hence the text-plus-window
	 * dedupe.
	 */
	private observeTurnFinished(summary: RuntimeTaskSessionSummary): void {
		const activity = summary.latestHookActivity;
		if (!activity || activity.hookEventName !== "agent_end") {
			return;
		}
		const finalMessage = activity.finalMessage ?? "";
		const at = Date.now();
		const previous = this.lastTurnFinishedByTaskId.get(summary.taskId);
		if (previous && previous.finalMessage === finalMessage && at - previous.at < TURN_FINISHED_DEDUPE_MS) {
			return;
		}
		this.lastTurnFinishedByTaskId.set(summary.taskId, { finalMessage, at });
		this.onTurnFinished?.(summary.taskId, cloneSummary(summary));
	}

	private getCachedHydratedMessages(taskId: string): ClineTaskMessage[] | null {
		const cachedMessages = this.hydratedMessagesByTaskId.get(taskId);
		if (!cachedMessages) {
			return null;
		}
		// Move the entry to the most-recently-used position.
		this.hydratedMessagesByTaskId.delete(taskId);
		this.hydratedMessagesByTaskId.set(taskId, cachedMessages);
		return cachedMessages;
	}

	private setCachedHydratedMessages(taskId: string, messages: ClineTaskMessage[]): void {
		this.hydratedMessagesByTaskId.delete(taskId);
		this.hydratedMessagesByTaskId.set(taskId, messages);
		while (this.hydratedMessagesByTaskId.size > MAX_HYDRATED_TASK_MESSAGES) {
			const oldestTaskId = this.hydratedMessagesByTaskId.keys().next().value;
			if (oldestTaskId === undefined) {
				break;
			}
			this.hydratedMessagesByTaskId.delete(oldestTaskId);
		}
	}

	emitMessage(taskId: string, message: ClineTaskMessage): void {
		const snapshot = cloneMessage(message);
		for (const listener of this.messageListeners) {
			listener(taskId, snapshot);
		}
	}

	applyTurnCheckpoint(taskId: string, checkpoint: RuntimeTaskTurnCheckpoint): RuntimeTaskSessionSummary | null {
		const entry = this.entries.get(taskId);
		if (!entry) {
			return null;
		}
		return updateSummary(entry, {
			latestTurnCheckpoint: checkpoint,
			previousTurnCheckpoint: entry.summary.latestTurnCheckpoint ?? null,
		});
	}

	recordAutoContinueDecision(taskId: string, record: AutoContinueRecord): RuntimeTaskSessionSummary | null {
		const entry = this.entries.get(taskId);
		if (!entry) {
			return null;
		}
		return updateSummary(entry, buildAutoContinueSummaryPatch(entry.summary, record));
	}

	markAutoContinueDelivery(taskId: string, update: AutoContinueDeliveryUpdate): RuntimeTaskSessionSummary | null {
		const entry = this.entries.get(taskId);
		if (!entry) {
			return null;
		}
		const patch = buildAutoContinueDeliveryPatch(entry.summary, update);
		return Object.keys(patch).length > 0 ? updateSummary(entry, patch) : entry.summary;
	}

	setAutoContinueDisabled(taskId: string, disabled: boolean): RuntimeTaskSessionSummary | null {
		const entry = this.entries.get(taskId);
		if (!entry) {
			return null;
		}
		if ((entry.summary.autoContinueDisabled ?? false) === disabled) {
			return entry.summary;
		}
		return updateSummary(entry, buildAutoContinueSuppressionPatch(disabled));
	}

	setQueuedTurnAt(taskId: string, armedAt: number | null): RuntimeTaskSessionSummary | null {
		const entry = this.entries.get(taskId);
		if (!entry) {
			return null;
		}
		// No write and no broadcast when nothing changed: the composer re-pushes the arm on every
		// (debounced) edit, and most of those pushes keep the same birth time.
		if ((entry.summary.queuedTurnAt ?? null) === armedAt) {
			return entry.summary;
		}
		return updateSummary(entry, { queuedTurnAt: armedAt });
	}

	setLastLand(taskId: string, land: RuntimeTaskLastLand): RuntimeTaskSessionSummary | null {
		const entry = this.entries.get(taskId);
		if (!entry) {
			return null;
		}
		return updateSummary(entry, { lastLand: land });
	}

	setLastAutoReview(taskId: string, review: RuntimeTaskReview): RuntimeTaskSessionSummary | null {
		const entry = this.entries.get(taskId);
		if (!entry) {
			return null;
		}
		return updateSummary(entry, { lastAutoReview: review });
	}

	dispose(): void {
		this.entries.clear();
		this.hydratedMessagesByTaskId.clear();
		this.lastTurnFinishedByTaskId.clear();
		this.summaryListeners.clear();
		this.messageListeners.clear();
	}
}

export function createInMemoryClineMessageRepository(
	options: InMemoryClineMessageRepositoryOptions = {},
): ClineMessageRepository {
	return new InMemoryClineMessageRepository(options);
}

export function createTaskEntryFromPersistedSession(
	taskId: string,
	messages: ClineSdkPersistedMessage[],
	summaryPatch: Partial<RuntimeTaskSessionSummary> = {},
): ClineTaskSessionEntry {
	const entry = createHydrationEntry(taskId);
	for (const message of messages) {
		hydratePersistedMessage(entry, taskId, message);
	}
	finalizeInterruptedToolCalls(entry, taskId);
	entry.summary = {
		...entry.summary,
		...summaryPatch,
		taskId,
		updatedAt: Date.now(),
	};
	return entry;
}

function hydratePersistedSessionMessages(taskId: string, messages: ClineSdkPersistedMessage[]): ClineTaskMessage[] {
	const entry = createHydrationEntry(taskId);
	for (const message of messages) {
		hydratePersistedMessage(entry, taskId, message);
	}
	finalizeInterruptedToolCalls(entry, taskId);
	return entry.messages.map((message) => cloneMessage(message));
}

/**
 * A persisted `tool_use` with no `tool_result` is a tool call that was cut off. Hydration starts its
 * transcript line as `tool_call_start`, which the chat renders as "running" — a restored card then
 * showed a spinner for a call that will never finish. Close it as interrupted instead; the prompt
 * handed to the SDK has the same call removed, so the two surfaces agree.
 */
function finalizeInterruptedToolCalls(entry: ClineTaskSessionEntry, taskId: string): void {
	for (const [toolCallId, messageId] of [...entry.toolMessageIdByToolCallId]) {
		const message = entry.messages.find((candidate) => candidate.id === messageId);
		if (!message || message.meta?.hookEventName !== "tool_call_start") {
			continue;
		}
		finishToolCallMessage(entry, taskId, {
			toolName: message.meta?.toolName ?? null,
			toolCallId,
			output: undefined,
			error: "Interrupted before the tool returned a result.",
			durationMs: null,
		});
	}
}

function createHydrationEntry(taskId: string): ClineTaskSessionEntry {
	return {
		summary: createDefaultSummary(taskId),
		messages: [],
		activeAssistantMessageId: null,
		activeReasoningMessageId: null,
		toolMessageIdByToolCallId: new Map<string, string>(),
		toolInputByToolCallId: new Map<string, unknown>(),
		suppressedToolCallIds: new Set<string>(),
	};
}

function hydratePersistedMessage(
	entry: ClineTaskSessionEntry,
	taskId: string,
	message: ClineSdkPersistedMessage,
): void {
	const persistedMetadata =
		message.metadata && typeof message.metadata === "object" && !Array.isArray(message.metadata)
			? message.metadata
			: null;
	const persistedDisplayRole =
		typeof persistedMetadata?.displayRole === "string" ? persistedMetadata.displayRole.trim().toLowerCase() : "";
	const persistedReason = typeof persistedMetadata?.reason === "string" ? persistedMetadata.reason.trim() : null;
	const persistedMessageKind = typeof persistedMetadata?.kind === "string" ? persistedMetadata.kind.trim() : null;
	const hydratedRole =
		persistedDisplayRole === "system" || persistedDisplayRole === "status"
			? (persistedDisplayRole as "system" | "status")
			: message.role;

	if (typeof message.content === "string") {
		appendPersistedTextMessage(
			entry,
			taskId,
			hydratedRole,
			message.content,
			persistedMetadata,
			persistedReason,
			persistedMessageKind,
		);
		return;
	}

	const textParts: string[] = [];
	const images: RuntimeTaskImage[] = [];
	const flushRichMessage = () => {
		if (textParts.length === 0 && images.length === 0) {
			return;
		}
		appendPersistedTextMessage(
			entry,
			taskId,
			hydratedRole,
			textParts.join("\n"),
			persistedMetadata,
			persistedReason,
			persistedMessageKind,
			images,
		);
		textParts.length = 0;
		images.length = 0;
	};

	for (const block of message.content) {
		if (block.type === "text") {
			textParts.push(block.text);
			continue;
		}
		if (block.type === "file") {
			textParts.push(`Attached file: ${block.path}`);
			continue;
		}
		if (block.type === "image") {
			if (typeof block.data === "string" && typeof block.mediaType === "string") {
				images.push({
					id: `${taskId}-image-${images.length}-${Date.now()}`,
					data: block.data,
					mimeType: block.mediaType,
				});
			} else if (typeof block.mediaType === "string") {
				textParts.push(`Attached image: ${block.mediaType}`);
			}
			continue;
		}

		flushRichMessage();

		if (block.type === "thinking") {
			appendPersistedReasoningMessage(entry, taskId, block.thinking);
			continue;
		}
		if (block.type === "redacted_thinking") {
			appendPersistedReasoningMessage(entry, taskId, "[redacted reasoning]");
			continue;
		}
		if (block.type === "tool_use") {
			// A `task_land` call whose arguments were unusable never did any work, and its row was
			// suppressed live. Hydration has to make the same decision, or a reload resurrects a
			// widget for a call that only ever produced a correction for the model.
			if (block.name === TASK_LAND_TOOL_NAME && readTaskLandInputRejection(block.input) !== null) {
				suppressToolCallMessage(entry, block.id);
				continue;
			}
			startToolCallMessage(entry, taskId, {
				toolName: block.name,
				toolCallId: block.id,
				input: block.input,
			});
			continue;
		}
		if (block.type === "tool_result") {
			if (takeSuppressedToolCall(entry, block.tool_use_id)) {
				continue;
			}
			const resultText = stringifyPersistedToolResult(block.content);
			finishToolCallMessage(entry, taskId, {
				toolName: readHydratedToolName(entry, block.tool_use_id),
				toolCallId: block.tool_use_id,
				output: block.is_error ? undefined : resultText,
				error: block.is_error ? resultText : null,
				durationMs: null,
			});
		}
	}

	flushRichMessage();
}

function appendPersistedTextMessage(
	entry: ClineTaskSessionEntry,
	taskId: string,
	role: "user" | "assistant" | "system" | "status",
	content: string,
	metadata?: Record<string, unknown> | null,
	reason?: string | null,
	messageKind?: string | null,
	images?: RuntimeTaskImage[],
): void {
	if (content.trim().length === 0 && (!images || images.length === 0)) {
		return;
	}
	// A rehydrated reply that is a serialization (a tool call a provider surfaced as text, or a
	// `task_land` payload) is not the agent's words, and the live transcript does not show it.
	if (role === "assistant" && !shouldWriteAssistantText(content)) {
		return;
	}
	const meta =
		metadata || reason || messageKind
			? {
					hookEventName: metadata ? "history_notice" : null,
					messageKind: messageKind ?? null,
					displayRole: typeof metadata?.displayRole === "string" ? metadata.displayRole : null,
					reason: reason ?? null,
				}
			: null;
	entry.messages.push(
		meta ? createMessageWithMeta(taskId, role, content, meta, images) : createMessage(taskId, role, content, images),
	);
}

function appendPersistedReasoningMessage(entry: ClineTaskSessionEntry, taskId: string, content: string): void {
	if (content.trim().length === 0) {
		return;
	}
	entry.messages.push(
		createMessageWithMeta(taskId, "reasoning", content, {
			streamType: "reasoning",
		}),
	);
}

function stringifyPersistedToolResult(
	content: string | Array<{ type: string; text?: string; path?: string; mediaType?: string }>,
): string {
	if (typeof content === "string") {
		return content;
	}
	return content
		.map((block) => {
			if (block.type === "text" && typeof block.text === "string") {
				return block.text;
			}
			if (block.type === "file" && typeof block.path === "string") {
				return `Attached file: ${block.path}`;
			}
			if (block.type === "image" && typeof block.mediaType === "string") {
				return `Attached image: ${block.mediaType}`;
			}
			try {
				return JSON.stringify(block, null, 2);
			} catch {
				return String(block);
			}
		})
		.filter((part) => part.trim().length > 0)
		.join("\n");
}

function readHydratedToolName(entry: ClineTaskSessionEntry, toolCallId: string): string | null {
	const messageId = entry.toolMessageIdByToolCallId.get(toolCallId);
	if (!messageId) {
		return null;
	}
	const existingMessage = entry.messages.find((message) => message.id === messageId);
	return existingMessage?.meta?.toolName ?? null;
}
