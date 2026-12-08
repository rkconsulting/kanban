// Task-oriented facade for native Cline sessions.
// runtime-api.ts uses this service to start sessions, send messages, load
// history, and subscribe to summaries and chat events without knowing SDK
// host, repository, or event-adapter details.
import type { AutoContinueRecord } from "../auto-continue/auto-continue-record";
import type {
	RuntimeClineReasoningEffort,
	RuntimeTaskImage,
	RuntimeTaskSessionInputOrigin,
	RuntimeTaskSessionMode,
	RuntimeTaskSessionSummary,
	RuntimeTaskTurnCheckpoint,
} from "../core/api-contract";
import { isHomeAgentSessionId } from "../core/home-agent-session";
import { resolveSessionMemoryInjection } from "../memory/session-memory-injection";
import { resolveHomeAgentAppendSystemPrompt } from "../prompts/append-system-prompt";
import { buildPlanModePrompt } from "../prompts/plan-mode-prompt";
import { buildTaskWorktreeContract } from "../prompts/task-worktree-contract";
import { resolveLinkedCheckoutGrants } from "../workspace/linked-checkouts";
import { captureTaskTurnCheckpoint, deleteTaskTurnCheckpointRef } from "../workspace/turn-checkpoints";
import type { KanbanClineCompactionConfig } from "./cline-compaction-settings";
import {
	compactPersistedMessagesForContextOverflow,
	formatContextOverflowMessage,
	isContextOverflowError,
	isContextOverflowMessage,
} from "./cline-context-overflow-compaction";
import { applyClineSessionEvent } from "./cline-event-adapter";
import {
	type ClineMessageRepository,
	createInMemoryClineMessageRepository,
	createTaskEntryFromPersistedSession,
} from "./cline-message-repository";
import { extractProviderErrorDetail, preferProviderErrorDetail } from "./cline-provider-error";
import { describeProviderFailure } from "./cline-provider-failure-message";
import { type ClineRuntimeSetup, createClineRuntimeSetup } from "./cline-runtime-setup";
import {
	type ClineSessionRuntime,
	type CreateInMemoryClineSessionRuntimeOptions,
	createInMemoryClineSessionRuntime,
} from "./cline-session-runtime";
import {
	type ClineTaskMessage,
	type ClineTaskSessionEntry,
	clearActiveTurnState,
	cloneSummary,
	createAssistantMessage,
	createDefaultSummary,
	createMessage,
	isCreditLimitError,
	now,
	setOrCreateAssistantMessage,
	updateSummary,
} from "./cline-session-state";
import { type SteerReceipt, selectDroppedSteerReceipts } from "./cline-steer-recovery";
import {
	CLINE_TURN_INTERRUPT_SETTLE_TIMEOUT_MS,
	type ClineTurnSettleTracker,
	createClineTurnSettleTracker,
} from "./cline-turn-settle";
import {
	type ClineRuntimeSetupLease,
	type ClineWatcherRegistry,
	createClineWatcherRegistry,
} from "./cline-watcher-registry";
import { SDK_DEFAULT_MODEL_ID, SDK_DEFAULT_PROVIDER_ID } from "./sdk-provider-boundary";
import {
	type ClineSdkPersistedMessage,
	type ClineSdkPromptDelivery,
	type ClineSdkSlashCommand,
	listClineSdkWorkflowSlashCommands,
	resolveClineSdkSystemPrompt,
} from "./sdk-runtime-boundary.js";
import { resolveCarriedSummaryPatch } from "./session-summary-carry";
import { readPersistedSessionCostUsd, resolveCarriedSpendPatch } from "./task-spend-carry";

export type { ClineTaskMessage } from "./cline-session-state";

/** Transcript line for a Kanban-issued nudge, so it never reads as a user message. */
const AUTO_CONTINUE_NOTE =
	"Auto-continue: the agent stopped mid-task, so Kanban nudged it to keep going. Reply to take back control.";

export interface StartClineTaskSessionRequest {
	taskId: string;
	cwd: string;
	prompt: string;
	startInPlanMode?: boolean;
	/** Normalized Kanban task title; written to SDK session metadata (best-effort). */
	taskTitle?: string;
	initialMessages?: ClineSdkPersistedMessage[];
	images?: RuntimeTaskImage[];
	resumeFromTrash?: boolean;
	resumeFromPersistence?: boolean;
	providerId?: string | null;
	modelId?: string | null;
	mode?: RuntimeTaskSessionMode;
	apiKey?: string | null;
	baseUrl?: string | null;
	reasoningEffort?: RuntimeClineReasoningEffort | null;
	systemPrompt?: string | null;
	/** Canonical main repo root (not the task worktree) for repo-local project memory. */
	workspacePath?: string;
	/** Branch the worktree was created from; used by the worktree contract prompt. */
	baseRef?: string;
	/** Proactive context compaction config forwarded to the SDK session. */
	compaction?: KanbanClineCompactionConfig;
	/**
	 * Last Kanban summary known for this task. A cold start (no live entry after a runtime restart)
	 * uses it to carry the task's already-incurred spend into the replaced summary.
	 */
	previousTaskSummary?: RuntimeTaskSessionSummary | null;
}

export interface ClineTaskSessionService {
	onSummary(listener: (summary: RuntimeTaskSessionSummary) => void): () => void;
	onMessage(listener: (taskId: string, message: ClineTaskMessage) => void): () => void;
	startTaskSession(request: StartClineTaskSessionRequest): Promise<RuntimeTaskSessionSummary>;
	stopTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null>;
	abortTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null>;
	cancelTaskTurn(taskId: string): Promise<RuntimeTaskSessionSummary | null>;
	sendTaskSessionInput(
		taskId: string,
		text: string,
		mode?: RuntimeTaskSessionMode,
		images?: RuntimeTaskImage[],
		origin?: RuntimeTaskSessionInputOrigin,
	): Promise<RuntimeTaskSessionSummary | null>;
	reloadTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null>;
	clearTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null>;
	rebindPersistedTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null>;
	/**
	 * Is this task's SDK session still bound to a live agent runtime?
	 *
	 * The summary's `state` cannot answer this: `awaiting_review` is both the resting state of a
	 * live session and the state a shutdown leaves behind. A start already in flight counts as
	 * live, so a revival racing a kickoff does not start a second session.
	 */
	isTaskSessionLive(taskId: string): boolean;
	getSummary(taskId: string): RuntimeTaskSessionSummary | null;
	listSummaries(): RuntimeTaskSessionSummary[];
	listMessages(taskId: string): ClineTaskMessage[];
	listSlashCommands(workspacePath: string): Promise<ClineSdkSlashCommand[]>;
	loadTaskSessionMessages(taskId: string): Promise<ClineTaskMessage[]>;
	applyTurnCheckpoint(taskId: string, checkpoint: RuntimeTaskTurnCheckpoint): RuntimeTaskSessionSummary | null;
	/** Records one auto-continue decision (a nudge or a deliberate stop) against the task summary. */
	recordAutoContinueDecision(taskId: string, record: AutoContinueRecord): RuntimeTaskSessionSummary | null;
	/**
	 * Records an informational warning on the task summary (a rebuilt worktree, say) so the
	 * composer can say what happened. Call it **after** the start/send it belongs to: dispatching
	 * a turn clears the previous warning.
	 */
	noteTaskSessionWarning(taskId: string, message: string): RuntimeTaskSessionSummary | null;
	dispose(): Promise<void>;
}

export interface CreateInMemoryClineTaskSessionServiceOptions {
	createSessionRuntime?: (options: CreateInMemoryClineSessionRuntimeOptions) => ClineSessionRuntime;
	createMessageRepository?: () => ClineMessageRepository;
	createRuntimeSetup?: (workspacePath: string) => Promise<ClineRuntimeSetup>;
	watcherRegistry?: ClineWatcherRegistry;
	/** How long a reply that needs its own turn waits for an interrupted turn to settle. */
	turnInterruptSettleTimeoutMs?: number;
}

function toErrorMessage(error: unknown): string {
	// Provider payloads (JSON bodies, AI SDK errors) hold a more useful message
	// than the collapsed `Error.message` the SDK surfaces.
	const providerMessage = extractProviderErrorDetail(error);
	if (providerMessage) {
		return providerMessage;
	}
	if (error instanceof Error) {
		const message = error.message.trim();
		if (message.length > 0) {
			return message;
		}
	}
	return "Unknown error";
}

function readAgentResultText(result: unknown): string | null {
	if (!result || typeof result !== "object") {
		return null;
	}
	if (!("text" in result)) {
		return null;
	}
	const text = result.text;
	if (typeof text !== "string") {
		return null;
	}
	const normalized = text.trim();
	return normalized.length > 0 ? normalized : null;
}

function formatStartWarnings(warnings: readonly string[] | undefined): string | null {
	if (!warnings) {
		return null;
	}
	const normalized = warnings.map((warning) => warning.trim()).filter((warning) => warning.length > 0);
	if (normalized.length === 0) {
		return null;
	}
	if (normalized.length === 1) {
		return normalized[0] ?? null;
	}
	return `${normalized[0]} (+${normalized.length - 1} more MCP warning${normalized.length === 2 ? "" : "s"})`;
}

export class InMemoryClineTaskSessionService implements ClineTaskSessionService {
	private readonly pendingTurnCancelTaskIds = new Set<string>();
	/**
	 * Tasks whose current turn was launched with "plan first, do not modify files". A plan turn
	 * cannot commit or push anything, so the adapter must not read its `GIT_STATUS:` line as a
	 * report.
	 * Cleared as soon as a later turn of its own is dispatched.
	 */
	private readonly planOnlyTurnTaskIds = new Set<string>();
	/**
	 * Turn-end count observed when Kanban asked for the abort behind each pending cancel, so the
	 * reply that follows can tell whether that turn already reported back.
	 */
	private readonly turnEndCountAtCancelByTaskId = new Map<string, number>();
	private readonly providerIdByTaskId = new Map<string, string>();
	/** Model kanban launched the task with, so a failure can name it. */
	private readonly modelIdByTaskId = new Map<string, string>();
	/** Raw provider text the SDK logger reported, per task, for the current turn. */
	private readonly providerErrorDetailByTaskId = new Map<string, string>();
	private readonly sessionRuntime: ClineSessionRuntime;
	private readonly messageRepository: ClineMessageRepository;
	private readonly watcherRegistry: ClineWatcherRegistry;
	private readonly runtimeSetupLeaseByWorkspacePath = new Map<string, Promise<ClineRuntimeSetupLease>>();
	private readonly turnSettleTracker: ClineTurnSettleTracker = createClineTurnSettleTracker();
	private readonly turnInterruptSettleTimeoutMs: number;
	/**
	 * Per-task promise for a session start that has been scheduled but has not yet bound a live
	 * session. A reply typed in that window (a card just restored from Done) waits for it instead
	 * of starting a second session for the same task.
	 */
	private readonly taskStartInFlight = new Map<string, Promise<void>>();
	/**
	 * Replies Kanban handed to the SDK as steers, per task, until the SDK proves it still holds them
	 * or they are re-dispatched. The SDK drops a steer without reporting it, so a receipt is the only
	 * way a Pause taken right after a send cannot swallow the message.
	 */
	private readonly steerReceiptsByTaskId = new Map<string, SteerReceipt[]>();

	constructor(options: CreateInMemoryClineTaskSessionServiceOptions = {}) {
		const createSessionRuntime = options.createSessionRuntime ?? createInMemoryClineSessionRuntime;
		const createMessageRepository = options.createMessageRepository ?? createInMemoryClineMessageRepository;
		this.turnInterruptSettleTimeoutMs =
			options.turnInterruptSettleTimeoutMs ?? CLINE_TURN_INTERRUPT_SETTLE_TIMEOUT_MS;
		this.watcherRegistry =
			options.watcherRegistry ??
			createClineWatcherRegistry({
				createRuntimeSetup: options.createRuntimeSetup ?? createClineRuntimeSetup,
			});
		this.sessionRuntime = createSessionRuntime({
			onTaskEvent: (taskId: string, event: unknown) => {
				this.handleTaskEvent(taskId, event);
			},
			onProviderErrorDetail: (taskId: string, detail: string) => {
				this.providerErrorDetailByTaskId.set(taskId, detail);
			},
		});
		this.messageRepository = createMessageRepository();
	}

	onSummary(listener: (summary: RuntimeTaskSessionSummary) => void): () => void {
		return this.messageRepository.onSummary(listener);
	}

	onMessage(listener: (taskId: string, message: ClineTaskMessage) => void): () => void {
		return this.messageRepository.onMessage(listener);
	}

	private resolveProviderIdForTask(taskId: string): string {
		const cached = this.providerIdByTaskId.get(taskId);
		if (cached) {
			return cached;
		}
		// Fall back to the runtime's last-start-request for tasks rebound from persistence.
		const fromRuntime = this.sessionRuntime.getTaskProviderId(taskId);
		if (fromRuntime) {
			this.providerIdByTaskId.set(taskId, fromRuntime);
			return fromRuntime;
		}
		return SDK_DEFAULT_PROVIDER_ID;
	}

	private isClineProviderForTask(taskId: string): boolean {
		return this.resolveProviderIdForTask(taskId) === "cline";
	}

	private emitTaskFailure(
		taskId: string,
		entry: ClineTaskSessionEntry,
		context: "start" | "send",
		error: unknown,
	): void {
		const sdkErrorMessage = toErrorMessage(error);
		const errorMessage =
			preferProviderErrorDetail(sdkErrorMessage, this.providerErrorDetailByTaskId.get(taskId)) ?? sdkErrorMessage;
		const creditLimitError = this.isClineProviderForTask(taskId) && isCreditLimitError(errorMessage);
		const displayMessage = isContextOverflowMessage(errorMessage)
			? formatContextOverflowMessage()
			: (describeProviderFailure(errorMessage, {
					providerId: this.resolveProviderIdForTask(taskId),
					modelId: this.modelIdByTaskId.get(taskId) ?? null,
				}) ?? errorMessage);
		if (!creditLimitError) {
			const systemMessage = createMessage(
				taskId,
				"system",
				`Cline SDK ${context} failed: ${displayMessage}. You can send another message to continue the conversation.`,
			);
			entry.messages.push(systemMessage);
			this.emitMessage(taskId, systemMessage);
		}
		clearActiveTurnState(entry);
		const errorSummary = updateSummary(entry, {
			state: "awaiting_review",
			reviewReason: "error",
			lastOutputAt: now(),
			lastHookAt: now(),
			warningMessage: creditLimitError ? null : displayMessage,
			latestHookActivity: {
				activityText: `${context === "start" ? "Start" : "Send"} failed: ${displayMessage}`,
				toolName: null,
				toolInputSummary: null,
				finalMessage: displayMessage,
				hookEventName: "agent_error",
				notificationType: creditLimitError ? "credit_limit" : null,
				source: "cline-sdk",
			},
		});
		this.emitSummary(errorSummary);
	}

	/**
	 * Decides how the next input reaches the session, settling whatever has to settle first.
	 *
	 * A reply typed while the agent owns its turn is **steered** into that running turn: the SDK
	 * folds it in at the top of the next agent-loop iteration, so the turn survives and the reply
	 * cannot be dropped. Aborting instead of steering is what used to lose those replies — for an
	 * interactive session whose agent cannot start a run yet the SDK queues the prompt, and that
	 * queue accepts nothing while the session is still aborting, so the send looked delivered and
	 * never ran. The one exception is a reply carrying images: the steer channel only carries
	 * prompt text, so an image reply still needs a turn of its own.
	 */
	private async prepareInputDelivery(input: {
		taskId: string;
		entry: ClineTaskSessionEntry;
		hasImages: boolean;
	}): Promise<ClineSdkPromptDelivery | undefined> {
		const { entry, hasImages } = input;
		// A Pause Kanban asked for is still aborting the previous turn, and the SDK drops anything
		// that arrives in that window, so the reply waits the canceled turn out first.
		await this.awaitCanceledTurn(input.taskId);
		// A steer the canceled turn threw away goes before this reply, so the user's earlier message
		// is answered first and the two never race into the same session.
		await this.recoverDroppedSteerInputs(input.taskId);
		if (entry.summary.state !== "running") {
			clearActiveTurnState(entry);
			return undefined;
		}
		if (!hasImages) {
			return "steer";
		}
		await this.interruptInFlightTurn(input.taskId);
		clearActiveTurnState(entry);
		return undefined;
	}

	/**
	 * Waits for a turn Kanban already canceled to report back, when one is still pending. The cancel
	 * marker stays set: the SDK reports one canceled turn twice, and the second report usually lands
	 * right after this reply is dispatched.
	 */
	private async awaitCanceledTurn(taskId: string): Promise<void> {
		if (!this.pendingTurnCancelTaskIds.has(taskId)) {
			this.turnEndCountAtCancelByTaskId.delete(taskId);
			return;
		}
		await this.turnSettleTracker.waitForSettle(
			taskId,
			this.turnEndCountAtCancelByTaskId.get(taskId) ?? 0,
			this.turnInterruptSettleTimeoutMs,
		);
	}

	/**
	 * Waits for a start already scheduled for this task (but not yet bound) to settle, so a reply
	 * typed right after a card is reopened lands on that session instead of starting a second one.
	 * The wait is bounded by the settle timeout so a stuck start cannot hang the send.
	 */
	private async awaitInFlightStart(taskId: string): Promise<void> {
		const pending = this.taskStartInFlight.get(taskId);
		if (!pending) {
			return;
		}
		let timer: ReturnType<typeof setTimeout> | null = null;
		try {
			await Promise.race([
				pending,
				new Promise<void>((resolve) => {
					timer = setTimeout(resolve, this.turnInterruptSettleTimeoutMs);
				}),
			]);
		} finally {
			if (timer) {
				clearTimeout(timer);
			}
		}
	}

	/**
	 * Stops the turn the agent currently owns so a reply that cannot be steered (it carries
	 * images) is delivered as a turn of its own. The SDK drops prompts that arrive while a
	 * session is still aborting, so waiting for the turn to settle is what makes the difference
	 * between a real send and a message that only looks sent.
	 */
	private async interruptInFlightTurn(taskId: string): Promise<void> {
		const turnEndCount = this.turnSettleTracker.turnEndCount(taskId);
		this.markTurnCancelPending(taskId, turnEndCount);
		await this.sessionRuntime.abortTaskSession(taskId).catch(() => null);
		await this.turnSettleTracker.waitForSettle(taskId, turnEndCount, this.turnInterruptSettleTimeoutMs);
	}

	/**
	 * Marks the current turn as Kanban's own abort. The adapter needs the marker to read the
	 * terminal events that follow as a cancel instead of a dead session, so it stays set until the
	 * newer turn proves it is live (see `handleTaskEvent`).
	 */
	private markTurnCancelPending(taskId: string, turnEndCount: number): void {
		this.pendingTurnCancelTaskIds.add(taskId);
		this.turnEndCountAtCancelByTaskId.set(taskId, turnEndCount);
	}

	private clearPendingTurnCancel(taskId: string): void {
		this.pendingTurnCancelTaskIds.delete(taskId);
		this.turnEndCountAtCancelByTaskId.delete(taskId);
	}

	private addSteerReceipt(taskId: string, receipt: SteerReceipt): void {
		const receipts = this.steerReceiptsByTaskId.get(taskId);
		if (receipts) {
			receipts.push(receipt);
			return;
		}
		this.steerReceiptsByTaskId.set(taskId, [receipt]);
	}

	private clearSteerReceipts(taskId: string): void {
		this.steerReceiptsByTaskId.delete(taskId);
	}

	/** Drops only the receipts a verification actually settled, so a reply added meanwhile survives. */
	private removeSteerReceipts(taskId: string, verified: readonly SteerReceipt[]): void {
		const current = this.steerReceiptsByTaskId.get(taskId);
		if (!current) {
			return;
		}
		const remaining = current.filter((receipt) => !verified.includes(receipt));
		if (remaining.length === 0) {
			this.steerReceiptsByTaskId.delete(taskId);
			return;
		}
		this.steerReceiptsByTaskId.set(taskId, remaining);
	}

	/**
	 * Re-sends a steered reply the SDK threw away, as a turn of its own.
	 *
	 * A steer is only delivered once the SDK actually holds it: `abort()` clears the pending queue
	 * and `enqueue` silently refuses a prompt that arrives while a session is aborting, so a Pause
	 * taken right after a send stopped the turn *and* lost the message while `send` reported
	 * success. The transcript already shows the reply, so nothing is added to it — the prompt is
	 * dispatched again and the turn continues.
	 *
	 * Runs at the turn boundary (the session `ended` event, where the SDK has stopped aborting) and
	 * before the next input is dispatched. A stopped or cleared session is a deliberate drop: there
	 * is nothing left to deliver onto, so those receipts are discarded instead.
	 */
	private async recoverDroppedSteerInputs(taskId: string): Promise<void> {
		const receipts = this.steerReceiptsByTaskId.get(taskId);
		if (!receipts || receipts.length === 0) {
			return;
		}
		// A dispatch that is still in flight settles the queue state for its own prompt, so wait for
		// every receipt before asking what the SDK holds.
		await Promise.allSettled(receipts.map((receipt) => receipt.settled));
		const entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry || !this.sessionRuntime.getTaskSessionId(taskId) || entry.summary.state === "interrupted") {
			// The session is gone (stopped, cleared, aborted): there is nothing to deliver onto, so
			// these replies are a deliberate loss.
			this.removeSteerReceipts(taskId, receipts);
			return;
		}
		if (entry.summary.state !== "idle" && entry.summary.state !== "awaiting_review") {
			// The turn is still live: verify at its boundary instead of guessing now.
			return;
		}
		this.removeSteerReceipts(taskId, receipts);
		const pendingPrompts = await this.sessionRuntime.listSessionPendingPrompts(taskId);
		const dropped = selectDroppedSteerReceipts(receipts, pendingPrompts);
		if (dropped.length === 0) {
			return;
		}
		const mode: RuntimeTaskSessionMode = entry.summary.mode ?? "act";
		for (const receipt of dropped) {
			clearActiveTurnState(entry);
			this.markTaskSessionRunning(entry, mode);
			try {
				await this.dispatchResolvedTaskInput({
					taskId,
					prompt: receipt.prompt,
					mode,
				});
			} catch (error) {
				this.emitTaskFailure(taskId, entry, "send", error);
				return;
			}
		}
	}

	/**
	 * Puts a summary into the "the agent is working" state for a turn that is starting. The caller
	 * decides whether the turn keeps streaming (a steer) or begins fresh.
	 */
	private markTaskSessionRunning(entry: ClineTaskSessionEntry, mode: RuntimeTaskSessionMode): void {
		const summary = updateSummary(entry, {
			state: "running",
			mode,
			reviewReason: null,
			warningMessage: null,
			lastOutputAt: now(),
			lastHookAt: now(),
			latestHookActivity: {
				activityText: "Agent active",
				toolName: null,
				toolInputSummary: null,
				finalMessage: null,
				hookEventName: "turn_start",
				notificationType: null,
				source: "cline-sdk",
			},
		});
		this.emitSummary(summary);
	}

	/** Dispatches one input, recovering from a context-overflow failure the same way for every path. */
	private async dispatchTaskInputAfterOverflowRetry(input: {
		taskId: string;
		prompt: string;
		mode: RuntimeTaskSessionMode;
		images?: RuntimeTaskImage[];
		delivery?: ClineSdkPromptDelivery;
	}): Promise<{ result: unknown; warnings?: string[] }> {
		try {
			return await this.dispatchResolvedTaskInput(input);
		} catch (error) {
			const recovered = await this.retryAfterContextOverflow({
				taskId: input.taskId,
				prompt: input.prompt,
				mode: input.mode,
				images: input.images,
				error,
			});
			if (recovered) {
				return recovered;
			}
			throw error;
		}
	}

	private async dispatchResolvedTaskInput(input: {
		taskId: string;
		prompt: string;
		mode?: RuntimeTaskSessionMode;
		images?: RuntimeTaskImage[];
		delivery?: ClineSdkPromptDelivery;
	}): Promise<{
		result: unknown;
		warnings?: string[];
	}> {
		if (this.sessionRuntime.getTaskSessionId(input.taskId)) {
			return {
				result: await this.sessionRuntime.sendTaskSessionInput(
					input.taskId,
					input.prompt,
					input.mode,
					input.images,
					input.delivery,
				),
			};
		}

		if (isHomeAgentSessionId(input.taskId) && !this.sessionRuntime.canRestartTaskSession(input.taskId)) {
			throw new Error(`No previous Cline session config is available for task ${input.taskId}.`);
		}

		const persistedSnapshot = await this.sessionRuntime.readPersistedTaskSession(input.taskId);
		const restartedSession = await this.sessionRuntime.restartTaskSession({
			taskId: input.taskId,
			prompt: input.prompt,
			mode: input.mode,
			images: input.images,
			initialMessages: persistedSnapshot?.messages,
		});
		return {
			result: restartedSession.result,
			warnings: restartedSession.warnings,
		};
	}

	private async retryAfterContextOverflow(input: {
		taskId: string;
		prompt: string;
		mode: RuntimeTaskSessionMode;
		images?: RuntimeTaskImage[];
		error: unknown;
	}): Promise<{ result: unknown; warnings?: string[] } | null> {
		if (!isContextOverflowError(input.error)) {
			return null;
		}

		const persistedSnapshot = await this.sessionRuntime.readPersistedTaskSession(input.taskId).catch(() => null);
		const compactedMessages = compactPersistedMessagesForContextOverflow(persistedSnapshot?.messages ?? []);
		if (!compactedMessages) {
			return null;
		}

		await this.sessionRuntime.stopTaskSession(input.taskId).catch(() => null);
		const restartedSession = await this.sessionRuntime.restartTaskSession({
			taskId: input.taskId,
			prompt: input.prompt,
			mode: input.mode,
			images: input.images,
			initialMessages: compactedMessages,
		});
		return {
			result: restartedSession.result,
			warnings: restartedSession.warnings,
		};
	}

	async startTaskSession(request: StartClineTaskSessionRequest): Promise<RuntimeTaskSessionSummary> {
		const existing = this.messageRepository.getTaskEntry(request.taskId);
		const resting = existing?.summary.state === "running" || existing?.summary.state === "awaiting_review";
		if (existing && resting) {
			// A restart from Done always rebuilds the entry: the card was retired, and its persisted
			// transcript and carried spend are the point of the restore.
			const rebuildsEntry = request.resumeFromTrash === true;
			const inPlaceResume = request.resumeFromPersistence === true;
			// An in-place resume is how a *dead* session comes back. For a live one it must be a
			// no-op: Kanban resurrects a task on selection, so rebuilding a live session here would
			// restart a working agent and drop its binding.
			if (!rebuildsEntry && (!inPlaceResume || this.isTaskSessionLive(request.taskId))) {
				return cloneSummary(existing.summary);
			}
		}

		const providerId = request.providerId?.trim().toLowerCase() || SDK_DEFAULT_PROVIDER_ID;
		this.providerIdByTaskId.set(request.taskId, providerId);
		// A new session's failures are not described by the previous session's payload.
		this.providerErrorDetailByTaskId.delete(request.taskId);
		const modelId = request.modelId?.trim() || SDK_DEFAULT_MODEL_ID;
		this.modelIdByTaskId.set(request.taskId, modelId);
		const resolvedMode: RuntimeTaskSessionMode = request.startInPlanMode ? "act" : (request.mode ?? "act");
		const normalizedPrompt = request.prompt.trim();
		const hasRequestImages = Boolean(request.images && request.images.length > 0);
		const initialState = request.resumeFromTrash
			? "awaiting_review"
			: normalizedPrompt.length > 0 || hasRequestImages
				? "running"
				: "idle";
		const initialReviewReason = request.resumeFromTrash ? "attention" : null;
		const shouldHydratePersistedHistory = request.resumeFromTrash || request.resumeFromPersistence;
		const persistedResumeSnapshot = shouldHydratePersistedHistory
			? await this.sessionRuntime.readPersistedTaskSession(request.taskId).catch(() => null)
			: null;
		// Replacing the summary must not reset what this task has already cost: the SDK reports
		// `usage` for the current process run only, so the earlier spend is carried over.
		const previousSummary = existing?.summary ?? request.previousTaskSummary ?? null;
		const carriedSpend = resolveCarriedSpendPatch(
			previousSummary,
			readPersistedSessionCostUsd(persistedResumeSnapshot),
		);
		// The rest of what the board already knows travels with it: without this an in-place
		// resume (opening a card after a restart) retired the agent's last report, its activity
		// line and its warning, and the card looked like nothing had ever happened on it.
		const carriedSummary = resolveCarriedSummaryPatch(previousSummary);

		const entry = persistedResumeSnapshot
			? createTaskEntryFromPersistedSession(request.taskId, persistedResumeSnapshot.messages, {
					state: initialState,
					mode: resolvedMode,
					workspacePath: request.cwd,
					startedAt: now(),
					lastOutputAt: now(),
					reviewReason: initialReviewReason,
					...carriedSpend,
					...carriedSummary,
				})
			: ({
					summary: {
						...createDefaultSummary(request.taskId),
						state: initialState,
						mode: resolvedMode,
						workspacePath: request.cwd,
						startedAt: now(),
						lastOutputAt: now(),
						reviewReason: initialReviewReason,
						...carriedSpend,
						...carriedSummary,
					},
					messages: [],
					activeAssistantMessageId: null,
					activeReasoningMessageId: null,
					toolMessageIdByToolCallId: new Map<string, string>(),
					toolInputByToolCallId: new Map<string, unknown>(),
				} satisfies ClineTaskSessionEntry);
		if (request.compaction?.contextWindowTokens) {
			entry.summary = { ...entry.summary, contextWindowTokens: request.compaction.contextWindowTokens };
		}
		this.messageRepository.setTaskEntry(request.taskId, entry);
		this.clearPendingTurnCancel(request.taskId);
		this.clearSteerReceipts(request.taskId);
		// The launch turn is plan-only when the card asks for a plan first: it is told not to modify
		// files, so it cannot commit or push anything and must not claim it did (see the adapter).
		if (request.startInPlanMode) {
			this.planOnlyTurnTaskIds.add(request.taskId);
		} else {
			this.planOnlyTurnTaskIds.delete(request.taskId);
		}

		if (!request.resumeFromTrash && (normalizedPrompt.length > 0 || hasRequestImages)) {
			const message = createMessage(request.taskId, "user", normalizedPrompt, request.images);
			entry.messages.push(message);
			this.emitMessage(request.taskId, message);
			const runningSummary = updateSummary(entry, {
				state: "running",
				reviewReason: null,
				lastOutputAt: now(),
				lastHookAt: now(),
				latestHookActivity: {
					activityText: "Agent active",
					toolName: null,
					toolInputSummary: null,
					finalMessage: null,
					hookEventName: "turn_start",
					notificationType: null,
					source: "cline-sdk",
				},
			});
			this.emitSummary(runningSummary);
		}
		this.emitSummary(entry.summary);

		const startCompletion = (async () => {
			const assistantCountBeforeStart = entry.messages.filter((message) => message.role === "assistant").length;
			try {
				const runtimeSetup = await this.ensureRuntimeSetup(request.cwd);
				const runtimePrompt = runtimeSetup.resolvePrompt(
					request.startInPlanMode ? buildPlanModePrompt(request.prompt) : request.prompt,
				);
				let systemPrompt =
					request.systemPrompt?.trim() ||
					(await resolveClineSdkSystemPrompt({
						cwd: request.cwd,
						providerId,
						rules: runtimeSetup.loadRules(),
					}));
				const appendedSystemPrompt = resolveHomeAgentAppendSystemPrompt(request.taskId);
				if (appendedSystemPrompt) {
					systemPrompt = `${systemPrompt}\n\n${appendedSystemPrompt}`;
				}
				// One seam for both memory layers (machine-wide, then repo-local), so a
				// session can never pick up one without the other.
				const memoryPrompt = await resolveSessionMemoryInjection({ repoPath: request.workspacePath });
				if (memoryPrompt) {
					systemPrompt = `${systemPrompt}\n\n${memoryPrompt}`;
				}
				// Granted checkouts are part of the perimeter, so they must be known before the
				// contract is written. Home sidebar sessions have no task worktree to widen.
				const linkedCheckouts =
					request.workspacePath && request.baseRef && !isHomeAgentSessionId(request.taskId)
						? await resolveLinkedCheckoutGrants({
								repoRoot: request.workspacePath,
								taskId: request.taskId,
								worktreePath: request.cwd,
							}).catch(() => [])
						: [];
				const worktreeContract = buildTaskWorktreeContract({
					worktreePath: request.cwd,
					repoPath: request.workspacePath ?? null,
					baseRef: request.baseRef ?? "",
					linkedCheckouts,
				});
				if (worktreeContract) {
					systemPrompt = `${systemPrompt}\n\n${worktreeContract}`;
				}

				const startResult = await this.sessionRuntime.startTaskSession({
					taskId: request.taskId,
					cwd: request.cwd,
					prompt: runtimePrompt,
					taskTitle: request.taskTitle,
					initialMessages: persistedResumeSnapshot?.messages ?? request.initialMessages,
					images: request.images,
					providerId,
					modelId,
					mode: resolvedMode,
					apiKey: request.apiKey,
					baseUrl: request.baseUrl,
					reasoningEffort: request.reasoningEffort,
					systemPrompt,
					userInstructionService: runtimeSetup.userInstructionService,
					requestToolApproval: runtimeSetup.requestToolApproval,
					compaction: request.compaction,
				});
				const warningMessage = formatStartWarnings(startResult.warnings);
				if (warningMessage) {
					this.emitSummary(
						updateSummary(entry, {
							warningMessage,
						}),
					);
				}

				const initialAgentText = readAgentResultText(startResult.result);
				if (initialAgentText) {
					const assistantCountAfterStart = entry.messages.filter((message) => message.role === "assistant").length;
					if (assistantCountAfterStart > assistantCountBeforeStart) {
						return;
					}
					const agentMessage =
						setOrCreateAssistantMessage(entry, request.taskId, initialAgentText) ??
						createAssistantMessage(entry, request.taskId, initialAgentText);
					this.emitMessage(request.taskId, agentMessage);
				}
			} catch (error) {
				this.emitTaskFailure(request.taskId, entry, "start", error);
			}
		})();
		// Track the background start so a reply typed before it binds does not spawn a second
		// session for the same task (see `awaitInFlightStart`).
		this.taskStartInFlight.set(request.taskId, startCompletion);
		void startCompletion.finally(() => {
			if (this.taskStartInFlight.get(request.taskId) === startCompletion) {
				this.taskStartInFlight.delete(request.taskId);
			}
		});

		return cloneSummary(entry.summary);
	}

	async stopTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null> {
		let entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry) {
			// Runtime restarts can clear in-memory task entries while the SDK still has a persisted
			// session for this task. Rebind first so stop() can target that recovered session id.
			const reboundSummary = await this.rebindPersistedTaskSession(taskId);
			if (!reboundSummary) {
				return null;
			}
			entry = this.messageRepository.getTaskEntry(taskId);
			if (!entry) {
				return reboundSummary;
			}
		}
		this.clearPendingTurnCancel(taskId);
		// A stopped session is a deliberate end: nothing may be re-sent onto it.
		this.clearSteerReceipts(taskId);
		this.turnSettleTracker.abandon(taskId);
		await this.sessionRuntime.stopTaskSession(taskId).catch(() => null);
		if (entry.summary.state === "idle") {
			return cloneSummary(entry.summary);
		}
		const summary = updateSummary(entry, {
			state: "interrupted",
			reviewReason: "interrupted",
			exitCode: null,
			lastOutputAt: now(),
		});
		this.emitSummary(summary);
		return summary;
	}

	async abortTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null> {
		const entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry) {
			return null;
		}
		this.clearPendingTurnCancel(taskId);
		// An abort reports the session as gone, so there is nothing to deliver a dropped steer onto.
		this.clearSteerReceipts(taskId);
		await this.sessionRuntime.abortTaskSession(taskId).catch(() => null);
		const summary = updateSummary(entry, {
			state: "interrupted",
			reviewReason: "interrupted",
			exitCode: null,
			lastOutputAt: now(),
		});
		this.emitSummary(summary);
		return summary;
	}

	async cancelTaskTurn(taskId: string): Promise<RuntimeTaskSessionSummary | null> {
		const entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry) {
			return null;
		}
		if (entry.summary.state !== "running") {
			return null;
		}
		// Kanban owns this abort, so the terminal event that follows is a cancel and not a dead
		// session. The marker stays until it is consumed; recording the turn-end count lets a
		// reply typed in the meantime know whether that event already arrived.
		this.markTurnCancelPending(taskId, this.turnSettleTracker.turnEndCount(taskId));
		await this.sessionRuntime.abortTaskSession(taskId).catch(() => null);
		clearActiveTurnState(entry);
		const summary = updateSummary(entry, {
			state: "idle",
			reviewReason: null,
			exitCode: null,
			lastOutputAt: now(),
			lastHookAt: now(),
			latestHookActivity: {
				activityText: "Turn canceled",
				toolName: null,
				toolInputSummary: null,
				finalMessage: null,
				hookEventName: "turn_canceled",
				notificationType: null,
				source: "cline-sdk",
			},
		});
		this.emitSummary(summary);
		return summary;
	}

	async sendTaskSessionInput(
		taskId: string,
		text: string,
		mode?: RuntimeTaskSessionMode,
		images?: RuntimeTaskImage[],
		origin?: RuntimeTaskSessionInputOrigin,
	): Promise<RuntimeTaskSessionSummary | null> {
		const entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry) {
			return null;
		}
		if (
			entry.summary.state !== "running" &&
			entry.summary.state !== "awaiting_review" &&
			entry.summary.state !== "idle" &&
			entry.summary.state !== "failed"
		) {
			return null;
		}
		const normalized = text.trim();
		const hasImages = Boolean(images && images.length > 0);
		const effectiveMode: RuntimeTaskSessionMode = mode ?? entry.summary.mode ?? "act";
		if (normalized.length === 0 && !hasImages) {
			return null;
		}
		if (!this.sessionRuntime.getTaskSessionId(taskId)) {
			// A start scheduled moments ago (a card just restored from Done, a fresh kickoff) may
			// still be binding its session. Wait for it so a quick reply continues on that session
			// instead of starting a second one for the same task.
			await this.awaitInFlightStart(taskId);
			if (!this.sessionRuntime.getTaskSessionId(taskId) && !this.sessionRuntime.canRestartTaskSession(taskId)) {
				// Nothing live and nothing to restart from: the caller has to (re)start the session.
				return null;
			}
		}
		// Decided before the transcript is touched: a steered reply joins the running turn, while
		// a reply that needs a turn of its own waits for any canceled turn to report back first.
		const delivery = await this.prepareInputDelivery({ taskId, entry, hasImages });
		if (delivery !== "steer") {
			// A turn of its own is a normal act turn: it may commit and push, so it may report. A
			// steered reply stays part of the running turn, plan-only or not.
			this.planOnlyTurnTaskIds.delete(taskId);
		}
		{
			// An auto-continue nudge is Kanban talking, not the user. Record it as a system note so
			// the transcript reads as an event ("the agent stalled, so we nudged it") instead of
			// showing text the user never typed. The prompt still goes to the model below.
			if (origin === "auto_continue") {
				const note = createMessage(taskId, "system", AUTO_CONTINUE_NOTE);
				entry.messages.push(note);
				this.emitMessage(taskId, note);
			} else {
				const message = createMessage(taskId, "user", normalized, images);
				entry.messages.push(message);
				this.emitMessage(taskId, message);
			}
			if (delivery === "steer") {
				// The turn keeps running, so its streaming message ids and activity line stay:
				// the reply is already visible above and the agent picks it up on its next step.
				this.emitSummary(
					updateSummary(entry, {
						state: "running",
						mode: effectiveMode,
						lastOutputAt: now(),
					}),
				);
			} else {
				clearActiveTurnState(entry);
				this.markTaskSessionRunning(entry, effectiveMode);
			}
			this.providerErrorDetailByTaskId.delete(taskId);
			const assistantCountBeforeSend = entry.messages.filter((message) => message.role === "assistant").length;
			void (async () => {
				const runtimeSetup = await this.ensureRuntimeSetup(entry.summary.workspacePath ?? "");
				const resolvedPrompt = runtimeSetup.resolvePrompt(normalized);
				const dispatch = this.dispatchTaskInputAfterOverflowRetry({
					taskId,
					prompt: resolvedPrompt,
					mode: effectiveMode,
					images,
					delivery,
				});
				if (delivery === "steer") {
					// The SDK can throw a steered reply away without telling anyone, so the receipt is
					// what lets a Pause right after this send give the reply back (see
					// `recoverDroppedSteerInputs`).
					this.addSteerReceipt(taskId, { prompt: resolvedPrompt, settled: dispatch });
				}
				return await dispatch;
			})()
				.then(({ result, warnings }) => {
					const warningMessage = formatStartWarnings(warnings);
					if (warningMessage) {
						this.emitSummary(
							updateSummary(entry, {
								warningMessage,
							}),
						);
					}
					const agentText = readAgentResultText(result);
					if (agentText) {
						const assistantCountAfterSend = entry.messages.filter(
							(message) => message.role === "assistant",
						).length;
						if (assistantCountAfterSend > assistantCountBeforeSend) {
							return;
						}
						const agentMessage =
							setOrCreateAssistantMessage(entry, taskId, agentText) ??
							createAssistantMessage(entry, taskId, agentText);
						this.emitMessage(taskId, agentMessage);
					}
				})
				.catch((error: unknown) => {
					this.emitTaskFailure(taskId, entry, "send", error);
				});
		}
		const summary = updateSummary(entry, {
			state: "running",
			mode: effectiveMode,
			reviewReason: null,
			lastOutputAt: now(),
		});
		this.emitSummary(summary);
		return summary;
	}

	async reloadTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null> {
		let entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry) {
			const reboundSummary = await this.rebindPersistedTaskSession(taskId);
			if (!reboundSummary) {
				return null;
			}
			entry = this.messageRepository.getTaskEntry(taskId);
			if (!entry) {
				return reboundSummary;
			}
		}

		this.clearPendingTurnCancel(taskId);
		this.clearSteerReceipts(taskId);
		await this.sessionRuntime.stopTaskSession(taskId).catch(() => null);
		clearActiveTurnState(entry);

		const effectiveMode: RuntimeTaskSessionMode = entry.summary.mode ?? "act";
		if (!this.sessionRuntime.getTaskSessionId(taskId)) {
			if (isHomeAgentSessionId(taskId) && !this.sessionRuntime.canRestartTaskSession(taskId)) {
				return null;
			}
		}
		this.providerErrorDetailByTaskId.delete(taskId);
		try {
			const { warnings } = await this.dispatchResolvedTaskInput({
				taskId,
				prompt: "",
				mode: effectiveMode,
			});
			const warningMessage = formatStartWarnings(warnings);
			const summary = updateSummary(entry, {
				state: "idle",
				mode: effectiveMode,
				reviewReason: null,
				warningMessage: warningMessage ?? null,
				lastOutputAt: now(),
			});
			this.emitSummary(summary);
			return cloneSummary(summary);
		} catch (error) {
			this.emitTaskFailure(taskId, entry, "start", error);
			return cloneSummary(entry.summary);
		}
	}

	async clearTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null> {
		const existingEntry = this.messageRepository.getTaskEntry(taskId);
		this.clearPendingTurnCancel(taskId);
		this.clearSteerReceipts(taskId);
		this.planOnlyTurnTaskIds.delete(taskId);
		this.turnSettleTracker.abandon(taskId);
		this.providerIdByTaskId.delete(taskId);
		this.modelIdByTaskId.delete(taskId);
		this.providerErrorDetailByTaskId.delete(taskId);
		await this.sessionRuntime.clearTaskSessions(taskId).catch(() => undefined);
		this.messageRepository.clearHydratedTaskMessages(taskId);
		if (!existingEntry) {
			return null;
		}

		const clearedEntry: ClineTaskSessionEntry = {
			summary: {
				...createDefaultSummary(taskId),
				mode: existingEntry.summary.mode,
				workspacePath: existingEntry.summary.workspacePath,
				// `/clear` resets the conversation, not the money the task has already spent.
				...resolveCarriedSpendPatch(existingEntry.summary),
			},
			messages: [],
			activeAssistantMessageId: null,
			activeReasoningMessageId: null,
			toolMessageIdByToolCallId: new Map<string, string>(),
			toolInputByToolCallId: new Map<string, unknown>(),
		};
		this.messageRepository.setTaskEntry(taskId, clearedEntry);
		this.emitSummary(clearedEntry.summary);
		return cloneSummary(clearedEntry.summary);
	}

	async rebindPersistedTaskSession(taskId: string): Promise<RuntimeTaskSessionSummary | null> {
		const existingEntry = this.messageRepository.getTaskEntry(taskId);
		if (existingEntry && existingEntry.summary.state !== "failed") {
			return cloneSummary(existingEntry.summary);
		}
		const snapshot = await this.sessionRuntime.readPersistedTaskSession(taskId);
		if (!snapshot) {
			return existingEntry ? cloneSummary(existingEntry.summary) : null;
		}
		const startedAt = Date.parse(snapshot.record.startedAt);
		const updatedAt = Date.parse(snapshot.record.updatedAt || snapshot.record.startedAt);
		const persistedCwd = typeof snapshot.record.cwd === "string" ? snapshot.record.cwd.trim() : "";
		const persistedWorkspaceRoot =
			typeof snapshot.record.workspaceRoot === "string" ? snapshot.record.workspaceRoot.trim() : "";
		const reboundState = existingEntry?.summary.state === "failed" ? "failed" : "awaiting_review";
		const reboundReviewReason = existingEntry?.summary.state === "failed" ? "error" : "attention";
		const entry = createTaskEntryFromPersistedSession(taskId, snapshot.messages, {
			agentId: "cline",
			// Rebinding after a restart rebuilds the summary, so the spend already reported for this
			// task has to come along or the card's cost readout drops to nothing.
			...resolveCarriedSpendPatch(existingEntry?.summary ?? null, readPersistedSessionCostUsd(snapshot)),
			state: reboundState,
			mode: existingEntry?.summary.mode ?? null,
			reviewReason: reboundReviewReason,
			workspacePath: persistedCwd || persistedWorkspaceRoot || null,
			startedAt: Number.isFinite(startedAt) ? startedAt : null,
			lastOutputAt: Number.isFinite(updatedAt) ? updatedAt : null,
			warningMessage: existingEntry?.summary.warningMessage ?? null,
			latestHookActivity: existingEntry?.summary.latestHookActivity ?? null,
			latestTurnCheckpoint: existingEntry?.summary.latestTurnCheckpoint ?? null,
			previousTurnCheckpoint: existingEntry?.summary.previousTurnCheckpoint ?? null,
		});
		this.messageRepository.setTaskEntry(taskId, entry);
		return cloneSummary(entry.summary);
	}

	isTaskSessionLive(taskId: string): boolean {
		// A start that has not bound its session yet is live in every sense that matters here:
		// reviving now would race it into a second session.
		return this.sessionRuntime.getTaskSessionId(taskId) !== null || this.taskStartInFlight.has(taskId);
	}

	getSummary(taskId: string): RuntimeTaskSessionSummary | null {
		return this.messageRepository.getSummary(taskId);
	}

	listSummaries(): RuntimeTaskSessionSummary[] {
		return this.messageRepository.listSummaries();
	}

	listMessages(taskId: string): ClineTaskMessage[] {
		return this.messageRepository.listMessages(taskId);
	}

	async listSlashCommands(workspacePath: string): Promise<ClineSdkSlashCommand[]> {
		const runtimeSetup = await this.ensureRuntimeSetup(workspacePath);
		await Promise.all([
			runtimeSetup.userInstructionService.refreshType("skill"),
			runtimeSetup.userInstructionService.refreshType("workflow"),
		]);
		return listClineSdkWorkflowSlashCommands(runtimeSetup.userInstructionService);
	}

	async loadTaskSessionMessages(taskId: string): Promise<ClineTaskMessage[]> {
		return await this.messageRepository.hydrateTaskMessages(taskId, async () => {
			return await this.sessionRuntime.readPersistedTaskSession(taskId);
		});
	}

	applyTurnCheckpoint(taskId: string, checkpoint: RuntimeTaskTurnCheckpoint): RuntimeTaskSessionSummary | null {
		const summary = this.messageRepository.applyTurnCheckpoint(taskId, checkpoint);
		if (!summary) {
			return null;
		}
		this.emitSummary(summary);
		return summary;
	}

	recordAutoContinueDecision(taskId: string, record: AutoContinueRecord): RuntimeTaskSessionSummary | null {
		const summary = this.messageRepository.recordAutoContinueDecision(taskId, record);
		if (!summary) {
			return null;
		}
		this.emitSummary(summary);
		return summary;
	}

	noteTaskSessionWarning(taskId: string, message: string): RuntimeTaskSessionSummary | null {
		const entry = this.messageRepository.getTaskEntry(taskId);
		const warning = message.trim();
		if (!entry || warning.length === 0) {
			return null;
		}
		const summary = updateSummary(entry, { warningMessage: warning });
		this.emitSummary(summary);
		return summary;
	}

	async dispose(): Promise<void> {
		await this.sessionRuntime.dispose();
		this.pendingTurnCancelTaskIds.clear();
		this.planOnlyTurnTaskIds.clear();
		this.turnEndCountAtCancelByTaskId.clear();
		this.steerReceiptsByTaskId.clear();
		this.modelIdByTaskId.clear();
		this.providerErrorDetailByTaskId.clear();
		this.taskStartInFlight.clear();
		for (const leasePromise of this.runtimeSetupLeaseByWorkspacePath.values()) {
			try {
				const lease = await leasePromise;
				await lease.release();
			} catch {
				// Ignore runtime setup disposal failures.
			}
		}
		this.runtimeSetupLeaseByWorkspacePath.clear();
		this.messageRepository.dispose();
	}

	private emitSummary(summary: RuntimeTaskSessionSummary): void {
		this.messageRepository.emitSummary(summary);
	}

	private emitMessage(taskId: string, message: ClineTaskMessage): void {
		this.messageRepository.emitMessage(taskId, message);
	}

	private shouldCaptureReviewCheckpoint(
		previousSummary: RuntimeTaskSessionSummary,
		nextSummary: RuntimeTaskSessionSummary | null,
	): nextSummary is RuntimeTaskSessionSummary {
		if (!nextSummary) {
			return false;
		}
		if (isHomeAgentSessionId(nextSummary.taskId) || !nextSummary.workspacePath) {
			return false;
		}
		return previousSummary.state !== "awaiting_review" && nextSummary.state === "awaiting_review";
	}

	private captureReviewCheckpoint(taskId: string, summary: RuntimeTaskSessionSummary): void {
		const nextTurn = (summary.latestTurnCheckpoint?.turn ?? 0) + 1;
		const staleRef = summary.previousTurnCheckpoint?.ref ?? null;
		void captureTaskTurnCheckpoint({
			cwd: summary.workspacePath ?? ".",
			taskId,
			turn: nextTurn,
		})
			.then((checkpoint) => {
				this.applyTurnCheckpoint(taskId, checkpoint);
				if (!staleRef) {
					return;
				}
				void deleteTaskTurnCheckpointRef({
					cwd: summary.workspacePath ?? ".",
					ref: staleRef,
				}).catch(() => {
					// Best effort cleanup only.
				});
			})
			.catch(() => {
				// Best effort checkpointing only.
			});
	}

	private async ensureRuntimeSetup(workspacePath: string): Promise<ClineRuntimeSetup> {
		const normalizedWorkspacePath = workspacePath.trim();
		let leasePromise = this.runtimeSetupLeaseByWorkspacePath.get(normalizedWorkspacePath);
		if (!leasePromise) {
			leasePromise = this.watcherRegistry.acquire(normalizedWorkspacePath);
			this.runtimeSetupLeaseByWorkspacePath.set(normalizedWorkspacePath, leasePromise);
		}
		const lease = await leasePromise;
		return lease.setup;
	}

	private handleTaskEvent(taskId: string, event: unknown): void {
		const entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry) {
			return;
		}
		const previousSummary = cloneSummary(entry.summary);
		let latestSummary: RuntimeTaskSessionSummary | null = null;
		applyClineSessionEvent({
			event,
			taskId,
			entry,
			pendingTurnCancelTaskIds: this.pendingTurnCancelTaskIds,
			planOnlyTurnTaskIds: this.planOnlyTurnTaskIds,
			isClineProvider: this.isClineProviderForTask(taskId),
			providerErrorDetail: this.providerErrorDetailByTaskId.get(taskId) ?? null,
			providerId: this.resolveProviderIdForTask(taskId),
			modelId: this.modelIdByTaskId.get(taskId) ?? null,
			onTurnSettled: () => {
				this.turnSettleTracker.settle(taskId);
				// The SDK has stopped aborting, so this is the first moment a dropped steer can be
				// handed back to it. A canceled turn clears its pending queue, and only the queue can
				// say whether the reply survived.
				void this.recoverDroppedSteerInputs(taskId);
			},
			emitSummary: (summary: RuntimeTaskSessionSummary) => {
				latestSummary = summary;
				this.emitSummary(summary);
			},
			emitMessage: (taskIdFromEvent: string, message: ClineTaskMessage) => {
				this.emitMessage(taskIdFromEvent, message);
			},
		});
		// A running turn means the newer one is live, so the canceled turn's terminal events are
		// behind us and its marker has done its job.
		if (entry.summary.state === "running") {
			this.clearPendingTurnCancel(taskId);
		}
		const shouldAbortForCreditLimit =
			entry.summary.latestHookActivity?.notificationType === "credit_limit" &&
			previousSummary?.latestHookActivity?.notificationType !== "credit_limit";
		if (this.shouldCaptureReviewCheckpoint(previousSummary, latestSummary)) {
			this.captureReviewCheckpoint(taskId, latestSummary);
		}
		if (shouldAbortForCreditLimit) {
			void this.sessionRuntime.abortTaskSession(taskId).catch(() => undefined);
		}
	}
}

export function createInMemoryClineTaskSessionService(
	options: CreateInMemoryClineTaskSessionServiceOptions = {},
): ClineTaskSessionService {
	return new InMemoryClineTaskSessionService(options);
}
