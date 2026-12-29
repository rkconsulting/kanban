// Task-oriented facade for native Cline sessions.
// runtime-api.ts uses this service to start sessions, send messages, load
// history, and subscribe to summaries and chat events without knowing SDK
// host, repository, or event-adapter details.
import type { AutoContinueDeliveryUpdate, AutoContinueRecord } from "../auto-continue/auto-continue-record";
import type {
	RuntimeClineReasoningEffort,
	RuntimeTaskChatForkResponse,
	RuntimeTaskChatProngSwitchResponse,
	RuntimeTaskChatPruneResponse,
	RuntimeTaskCompactionStats,
	RuntimeTaskContextCompactResponse,
	RuntimeTaskGuardConfirmResponse,
	RuntimeTaskGuardPending,
	RuntimeTaskImage,
	RuntimeTaskLandResponse,
	RuntimeTaskLastLand,
	RuntimeTaskProng,
	RuntimeTaskReview,
	RuntimeTaskSessionInputOrigin,
	RuntimeTaskSessionMode,
	RuntimeTaskSessionSummary,
	RuntimeTaskTurnCheckpoint,
} from "../core/api-contract";
import { isHomeAgentSessionId } from "../core/home-agent-session";
import { resolveTaskSpendUsd } from "../core/task-spend";
import { resolveHomeAgentAppendSystemPrompt } from "../prompts/append-system-prompt";
import { buildPlanModePrompt } from "../prompts/plan-mode-prompt";
import { buildTaskWorktreeContract } from "../prompts/task-worktree-contract";
import {
	isQueuedTurnBoundary,
	isQueuedTurnEmpty,
	normalizeQueuedTurn,
	type QueuedTurnInput,
} from "../queued-turn/queued-turn";
import { armQueuedTurn, clearQueuedTurn, readQueuedTurn, takeQueuedTurn } from "../queued-turn/queued-turn-store";
import { resolveSessionContextInjection } from "../skills/session-context-injection";
import { recordTaskAgentTime } from "../time-tracking/time-tracking-store";
import { describeGuardBlocked, describeGuardGranted, describeGuardPending } from "../turn-guard/turn-guard-message";
import { loadTurnGuardSettings, type TurnGuardSettings } from "../turn-guard/turn-guard-settings";
import { nextSpendGuardStep, resolveSpendGuardCheck, resolveSpendGuardStep } from "../turn-guard/turn-guard-spend";
import type { UsageSample } from "../usage/usage-buckets";
import { isTaskWorktreePath, resolveOwningRepositoryPath } from "../workspace/kanban-worktree-roots";
import { resolveLinkedCheckoutGrants } from "../workspace/linked-checkouts";
import { loadLinkedProjectHandoffSettingsForRepo, loadLinkedProjectLinks } from "../workspace/linked-project-links";
import { readTaskLandResult } from "../workspace/task-land-result-store";
import { captureTaskTurnCheckpoint, deleteTaskTurnCheckpointRef } from "../workspace/turn-checkpoints";
import { normalizeUserTurnText, resolveRewindCut } from "./cline-chat-fork";
import { describeCompactionNote, formatTokenCount } from "./cline-compaction-report";
import {
	type KanbanClineCompactionConfig,
	normalizeCompactionRetentionRatio,
	resolveCompactionTriggerTokens,
} from "./cline-compaction-settings";
import {
	extractContextLimitTokens,
	formatContextOverflowMessageWithDetail,
	isContextOverflowError,
	isContextOverflowMessage,
} from "./cline-context-overflow-compaction";
import { applyClineSessionEvent } from "./cline-event-adapter";
import { type ContextCompactionReport, compactPersistedMessagesForContextOverflow } from "./cline-history-compaction";
import {
	type ClineMessageRepository,
	createInMemoryClineMessageRepository,
	createTaskEntryFromPersistedSession,
} from "./cline-message-repository";
import {
	extractProviderErrorDetail,
	isGenericProviderErrorMessage,
	preferProviderErrorDetail,
} from "./cline-provider-error";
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
	joinSessionWarningMessages,
	now,
	setOrCreateAssistantMessage,
	updateSummary,
} from "./cline-session-state";
import { type SteerReceipt, selectDroppedSteerReceipts } from "./cline-steer-recovery";
import {
	formatInterruptedToolCallRecoveryNotice,
	formatInterruptedToolCallRepairNotice,
	isMissingToolResultsErrorMessage,
	repairDanglingToolCalls,
} from "./cline-tool-history-repair";
import {
	CLINE_TURN_INTERRUPT_SETTLE_TIMEOUT_MS,
	type ClineTurnSettleTracker,
	createClineTurnSettleTracker,
} from "./cline-turn-settle";
import { settleTurnTimingPatch } from "./cline-turn-timing";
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
import { buildTaskLandCompletedTurnPatch, readTaskLandTurnCompletion } from "./task-land-completion";
import { toLastLand } from "./task-land-summary";
import {
	appendForkProng,
	buildProngLabel,
	createInitialProng,
	prongsAfterPrune,
	resolveActiveProng,
	resolveTaskProngs,
	withProngSession,
} from "./task-prongs";
import { readPersistedSessionCostUsd, resolveCarriedSpendPatch } from "./task-spend-carry";

export type { ClineTaskMessage } from "./cline-session-state";

/** Transcript line for a Kanban-issued nudge, so it never reads as a user message. */
const AUTO_CONTINUE_NOTE =
	"Auto-continue: the agent stopped mid-task, so Kanban nudged it to keep going. Reply to take back control.";

/** How long `turn-guard.json` is trusted before the next read. A settings change is not urgent. */
const TURN_GUARD_SETTINGS_TTL_MS = 5_000;

/** The activity line a guard writes, in one shape so every guard event looks the same. */
function guardActivityPatch(
	activityText: string,
	toolName: string | null,
	toolInputSummary: string | null,
): Pick<RuntimeTaskSessionSummary, "latestHookActivity"> {
	return {
		latestHookActivity: {
			activityText,
			toolName,
			toolInputSummary,
			finalMessage: activityText,
			hookEventName: "turn_guard",
			notificationType: null,
			source: "kanban",
		},
	};
}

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
	 * The model's real context window, for the meter. `compaction.contextWindowTokens` may be
	 * deliberately smaller: a provider counts the prompt *plus* the reserved output against the
	 * window, so compaction aims at a budget a request can actually fill.
	 */
	contextWindowTokens?: number | null;
	/**
	 * The prompt budget a request can actually fill (`contextWindowTokens` minus the reserved
	 * output), derived by `resolveKanbanCompactionConfig`. The meter divides by this, so a measured
	 * prompt is compared with what the provider will really accept.
	 */
	contextBudgetTokens?: number | null;
	/**
	 * Last Kanban summary known for this task. A cold start (no live entry after a runtime restart)
	 * uses it to carry the task's already-incurred spend into the replaced summary.
	 */
	previousTaskSummary?: RuntimeTaskSessionSummary | null;
	/**
	 * The conversation prong this start opens. Defaults to the summary's active prong (or the newest
	 * one). Every start binds the prong to the session it just created, so a prong always points at
	 * wherever its transcript currently lives.
	 */
	prongId?: string;
	/** The conversation graph to install; omitted keeps the one the task already has. */
	prongs?: RuntimeTaskProng[];
	/**
	 * `initialMessages` is the task's whole conversation — rebuild the entry from it and start a new
	 * session on it. Used to open a prong, where the history comes from Kanban's own cut rather than
	 * from the newest persisted session.
	 */
	rebuildFromHistory?: boolean;
	/** The conversation is being replaced, so the old turns' diffs no longer describe it. */
	clearTurnCheckpoints?: boolean;
}

/**
 * What opening a prong needs beyond the conversation itself: the launch configuration the runtime
 * resolved for this task. The conversation fields are owned by the prong path, which is why they
 * are omitted here — a caller cannot accidentally start a turn nobody asked for.
 */
export type TaskProngLaunchRequest = Omit<
	StartClineTaskSessionRequest,
	| "taskId"
	| "prompt"
	| "images"
	| "initialMessages"
	| "prongId"
	| "prongs"
	| "rebuildFromHistory"
	| "clearTurnCheckpoints"
	| "resumeFromTrash"
	| "resumeFromPersistence"
>;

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
	 * Drops the older half of this task's conversation so the next request fits the model's prompt
	 * budget, on the user's click. Restarts the session on the compacted history and reports why
	 * nothing happened when it did nothing.
	 */
	compactTaskSession(taskId: string): Promise<RuntimeTaskContextCompactResponse>;
	/**
	 * The user's answer to a pending turn guard: grant the next spend step (or reset the repeat
	 * history) and clear the question.
	 *
	 * It deliberately does not dispatch a turn. Confirming and resuming are two steps of one click in
	 * the UI, but keeping the runtime's confirmation to "raise the allowance" is what stops a
	 * confirmation from racing a send into one session — and it leaves a stopped card resumable with
	 * the ordinary Continue even if the browser goes away mid-dialog.
	 */
	confirmTaskGuard(taskId: string): RuntimeTaskGuardConfirmResponse;
	/**
	 * Branches the conversation at one of its user turns, keeping the prong it forked from.
	 * `text` is the forked turn's message; empty forks the branch point and lets the composer
	 * take it from there. Refused while a turn is running — two prongs never run at once.
	 */
	forkTaskSession(input: {
		taskId: string;
		messageId: string;
		text: string;
		launch: TaskProngLaunchRequest;
	}): Promise<RuntimeTaskChatForkResponse>;
	/** Opens another prong: rebuilds its history into a fresh session and makes it active. */
	switchTaskProng(input: {
		taskId: string;
		prongId: string;
		launch: TaskProngLaunchRequest;
	}): Promise<RuntimeTaskChatProngSwitchResponse>;
	/**
	 * Resets the task to just before one of its user turns — the message and everything after it is
	 * removed, along with the forks that branched from the removed part. Destructive by design.
	 */
	pruneTaskSession(input: {
		taskId: string;
		messageId: string;
		launch: TaskProngLaunchRequest;
	}): Promise<RuntimeTaskChatPruneResponse>;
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
	/**
	 * Reads the task's transcript, from memory when a session is live and from the persisted SDK
	 * session otherwise.
	 *
	 * `onPersistedSpendUsd` is called with the spend the SDK recorded for that persisted session when
	 * the transcript had to be read from it. That is the only durable copy of what a task has cost
	 * (`sessions.json` is written by the browser), so the transcript read is where a summary a stale
	 * restart hydrated can be repaired from — the hydrated copy lives in the terminal manager, which
	 * is why the caller applies the figure rather than this service.
	 */
	loadTaskSessionMessages(
		taskId: string,
		onPersistedSpendUsd?: (persistedCostUsd: number | null) => void,
	): Promise<ClineTaskMessage[]>;
	applyTurnCheckpoint(taskId: string, checkpoint: RuntimeTaskTurnCheckpoint): RuntimeTaskSessionSummary | null;
	/** Records one auto-continue decision (a nudge or a deliberate stop) against the task summary. */
	recordAutoContinueDecision(taskId: string, record: AutoContinueRecord): RuntimeTaskSessionSummary | null;
	/** Records whether the nudge actually reached the session. */
	markAutoContinueDelivery(taskId: string, update: AutoContinueDeliveryUpdate): RuntimeTaskSessionSummary | null;
	/** The user's per-task "don't nudge this card again" switch. */
	setAutoContinueDisabled(taskId: string, disabled: boolean): RuntimeTaskSessionSummary | null;
	/**
	 * Arms (or refreshes), or with `null` disarms, the composer's queued turn for this task.
	 *
	 * The runtime holds the message itself, because it sends it the moment this task's turn ends —
	 * whichever project, card or tab the browser is showing. `null` when the task has no live
	 * session for the runtime to record it on.
	 */
	setTaskQueuedTurn(taskId: string, queuedTurn: QueuedTurnInput | null): RuntimeTaskSessionSummary | null;
	/** Records the last land Kanban observed for this task. */
	setLastLand(taskId: string, land: RuntimeTaskLastLand): RuntimeTaskSessionSummary | null;
	/**
	 * What a land the `task_land` tool just completed means for the turn: the checks, and the
	 * settlement of a completed turn. A landing still needs the agent (`conflicted` / `failed`),
	 * which keeps the turn.
	 */
	recordTaskLandOutcome(taskId: string, result: RuntimeTaskLandResponse): RuntimeTaskSessionSummary | null;
	/** Records the review of the last landed commit. */
	setLastAutoReview(taskId: string, review: RuntimeTaskReview): RuntimeTaskSessionSummary | null;
	/**
	 * Records an informational warning on the task summary (a rebuilt worktree, say) so the
	 * composer can say what happened. Call it **after** the start/send it belongs to: dispatching
	 * a turn clears the previous warning.
	 */
	noteTaskSessionWarning(taskId: string, message: string): RuntimeTaskSessionSummary | null;
	dispose(): Promise<void>;
}

/**
 * How long a reply typed while a start is still binding waits for that start.
 *
 * Its own budget on purpose: the interrupt-settle timeout is a much shorter value aimed at a turn
 * that is unwinding, and reusing it here made a quick reply fall back to a cold start as soon as
 * the start did any real work (the system prompt, memory, the skills index). Waiting is always
 * better than opening a second session for the same task.
 */
const DEFAULT_START_IN_FLIGHT_TIMEOUT_MS = 5_000;

export interface CreateInMemoryClineTaskSessionServiceOptions {
	createSessionRuntime?: (options: CreateInMemoryClineSessionRuntimeOptions) => ClineSessionRuntime;
	createMessageRepository?: () => ClineMessageRepository;
	createRuntimeSetup?: (workspacePath: string) => Promise<ClineRuntimeSetup>;
	watcherRegistry?: ClineWatcherRegistry;
	/** How long a reply that needs its own turn waits for an interrupted turn to settle. */
	turnInterruptSettleTimeoutMs?: number;
	/**
	 * One call per completed model request, carrying that request's token/cost deltas and measured
	 * window. The machine-wide usage ledger is the consumer; the service adds the attribution
	 * (project, task, resolved provider/model) the adapter cannot know.
	 */
	recordUsage?: (sample: UsageSample) => void;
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
	/**
	 * The resolved compaction config per task.
	 *
	 * The SDK's own pre-turn hook estimates a conversation as `chars / 4` of the messages alone — no
	 * system prompt, no tool schemas — so a code-heavy prompt reads 10–20 % smaller than the provider
	 * counts it, and a prompt can overflow while that estimate sits below the trigger. This map is
	 * what lets Kanban answer to the *measured* prompt size instead (see
	 * `compactBeforeDispatchIfOverBudget`).
	 */
	private readonly compactionByTaskId = new Map<string, KanbanClineCompactionConfig>();
	/** Tasks already given their one compaction-and-retry for the current failure. */
	private readonly overflowRecoveredTaskIds = new Set<string>();
	/** Tasks whose queued turn has a dispatch scheduled, so a burst of settles fires it once. */
	private readonly queuedTurnDispatchTaskIds = new Set<string>();
	private readonly sessionRuntime: ClineSessionRuntime;
	private readonly messageRepository: ClineMessageRepository;
	private readonly watcherRegistry: ClineWatcherRegistry;
	private readonly runtimeSetupLeaseByWorkspacePath = new Map<string, Promise<ClineRuntimeSetupLease>>();
	private readonly turnSettleTracker: ClineTurnSettleTracker = createClineTurnSettleTracker();
	private readonly turnInterruptSettleTimeoutMs: number;
	/**
	 * Sink for one sample per completed model request (the machine-wide usage ledger). The adapter
	 * reports the request's own numbers; this service adds the attribution it already holds.
	 */
	private readonly recordUsage: ((sample: UsageSample) => void) | null;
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
	/**
	 * The prompt Kanban last dispatched for each task. Resuming a turn that the AI SDK refused to
	 * build (an interrupted tool call) needs the text that was lost, and the turn itself is already
	 * over by the time the failure is reported.
	 */
	private readonly lastDispatchedPromptByTaskId = new Map<string, string>();
	/**
	 * Tasks whose current failure was already turned into a notice. The SDK reports an ending more
	 * than once (`error` and then `run-failed`), and a throw can be reported on top of both.
	 */
	private readonly interruptedToolCallNoticeTaskIds = new Set<string>();
	/** Tasks already repaired and re-dispatched once in this session ("once is enough"). */
	private readonly interruptedToolCallRecoveredTaskIds = new Set<string>();
	/** A retirement is in flight, so a send that lands mid-repair waits it out instead of reusing it. */
	private readonly interruptedToolCallRetirementByTaskId = new Map<string, Promise<void>>();
	/**
	 * Machine-wide turn-guard settings, re-read at most every few seconds.
	 *
	 * A file read per event would put a `stat` on the token path; the TTL is what lets a Settings
	 * change reach the next tool call (and the next spend check) without a restart.
	 */
	private turnGuardSettingsCache: { loadedAt: number; settings: TurnGuardSettings } | null = null;
	/**
	 * Tasks whose turn the guard is currently stopping. The turn keeps emitting for a moment after
	 * the abort (a usage event, a straggling tool call), and a second trigger must not fire a second
	 * abort on a turn that is already unwinding.
	 */
	private readonly guardStopTaskIds = new Set<string>();
	/**
	 * The agent-time total already mirrored into the task's time-tracking record, per task.
	 *
	 * A settled turn books a delta on the summary; this map turns that total into the increment
	 * the durable record still owes, so the record can never double-book a carried total. The
	 * first summary this runtime sees seeds the baseline without booking (the same adopt-never-act
	 * rule auto-continue follows).
	 */
	private readonly recordedAgentTimeByTaskId = new Map<string, number>();
	/**
	 * The repository (main checkout) each task's session was started in.
	 *
	 * A summary's own `workspacePath` is the task worktree, and the time-tracking store keeps one
	 * record per repository path — so booking against the worktree would mint a per-task record that
	 * nothing ever reads back. Only a summary that outlived this runtime lacks this.
	 */
	private readonly repoPathByTaskId = new Map<string, string>();

	constructor(options: CreateInMemoryClineTaskSessionServiceOptions = {}) {
		const createSessionRuntime = options.createSessionRuntime ?? createInMemoryClineSessionRuntime;
		const createMessageRepository = options.createMessageRepository ?? createInMemoryClineMessageRepository;
		this.turnInterruptSettleTimeoutMs =
			options.turnInterruptSettleTimeoutMs ?? CLINE_TURN_INTERRUPT_SETTLE_TIMEOUT_MS;
		this.recordUsage = options.recordUsage ?? null;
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
		this.applyTaskFailure(
			taskId,
			entry,
			context,
			toErrorMessage(error),
			this.providerErrorDetailByTaskId.get(taskId) ?? null,
		);
	}

	/**
	 * Records one failed turn. Both failure shapes funnel here: a dispatch that rejected, and a
	 * dispatch that *resolved* with the provider's wrapper as its result text (the AI SDK reports an
	 * interactive run failure either way). Without the second caller a failed run was written to the
	 * transcript as assistant prose — "Provider returned error" appearing as if the model had said
	 * it — and the task summary lost the provider detail Kanban had already captured.
	 */
	private applyTaskFailure(
		taskId: string,
		entry: ClineTaskSessionEntry,
		context: "start" | "send",
		sdkErrorMessage: string,
		providerDetail: string | null,
	): void {
		const errorMessage = preferProviderErrorDetail(sdkErrorMessage, providerDetail) ?? sdkErrorMessage;
		// A tool call that was cut off leaves a conversation the AI SDK refuses to build a request
		// from. That is not something the user can retry (tools are issued by the agent), so Kanban
		// repairs the history and resumes the request itself — see
		// `startInterruptedToolCallRecovery`.
		if (isMissingToolResultsErrorMessage(errorMessage)) {
			// The summary has not been overwritten yet, so its warning is the one to carry forward.
			this.startInterruptedToolCallRecovery(taskId, entry, entry.summary.warningMessage);
			return;
		}
		// An overflow that arrived as a *resolved* run failure never passes through the dispatch's
		// rejection path, which is where compaction used to live — so the turn simply ended. Both
		// shapes are handled here instead, once per failure.
		if (isContextOverflowMessage(errorMessage) && !this.overflowRecoveredTaskIds.has(taskId)) {
			// Background: the caller is a synchronous failure path. A recovery that cannot be started
			// reports the failure itself, so nothing is lost if this promise never settles.
			void this.startContextOverflowRecovery(taskId, entry, {
				context,
				sdkErrorMessage,
				providerDetail,
			}).catch(() => undefined);
			return;
		}
		this.recordTaskFailure(taskId, entry, context, errorMessage);
	}

	/**
	 * Compacts and re-dispatches the turn the provider refused for context size.
	 *
	 * The prompt is the one Kanban last dispatched: the turn is already over by the time the failure
	 * is reported, so nothing else still remembers the text. When there is nothing to compact (a short
	 * conversation, a session that cannot be restarted) the failure is recorded as it always was.
	 */
	private async startContextOverflowRecovery(
		taskId: string,
		entry: ClineTaskSessionEntry,
		failure: { context: "start" | "send"; sdkErrorMessage: string; providerDetail: string | null },
	): Promise<void> {
		this.overflowRecoveredTaskIds.add(taskId);
		const prompt = this.lastDispatchedPromptByTaskId.get(taskId)?.trim() ?? "";
		const canRecover =
			prompt.length > 0 &&
			this.compactionByTaskId.get(taskId)?.enabled === true &&
			this.sessionRuntime.canRestartTaskSession(taskId);
		if (!canRecover) {
			const errorMessage = preferProviderErrorDetail(failure.sdkErrorMessage, failure.providerDetail);
			this.recordTaskFailure(taskId, entry, failure.context, errorMessage ?? failure.sdkErrorMessage);
			return;
		}
		const mode: RuntimeTaskSessionMode = entry.summary.mode ?? "act";
		clearActiveTurnState(entry);
		this.markTaskSessionRunning(entry, mode);
		try {
			const recovered = await this.compactTaskConversation(taskId, entry, {
				prompt,
				mode,
				reason: "overflow",
			});
			if (recovered) {
				return;
			}
		} catch {
			// Fall through: the failure is reported below, exactly as a turn that cannot fit.
		}
		clearActiveTurnState(entry);
		const errorMessage = preferProviderErrorDetail(failure.sdkErrorMessage, failure.providerDetail);
		this.recordTaskFailure(taskId, entry, failure.context, errorMessage ?? failure.sdkErrorMessage);
	}

	/** Records one failed turn: the transcript note, the warning and the summary patch. */
	private recordTaskFailure(
		taskId: string,
		entry: ClineTaskSessionEntry,
		context: "start" | "send",
		errorMessage: string,
	): void {
		const creditLimitError = this.isClineProviderForTask(taskId) && isCreditLimitError(errorMessage);
		// A rejected request reports no usage, so the provider's stated ceiling is the only honest
		// "you are over the limit" fact the meter can show for this turn.
		const contextLimitTokens = extractContextLimitTokens(errorMessage);
		const displayMessage = isContextOverflowMessage(errorMessage)
			? formatContextOverflowMessageWithDetail(errorMessage)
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
			// A failed turn still ran for as long as it ran: booking the clock here is what keeps
			// the marker from billing the idle gap before the next send.
			...settleTurnTimingPatch(entry.summary),
			lastOutputAt: now(),
			lastHookAt: now(),
			warningMessage: creditLimitError ? null : displayMessage,
			...(contextLimitTokens === null ? {} : { contextLimitHit: { limit: contextLimitTokens, at: now() } }),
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
	 * Handles a turn the AI SDK refused to build because its history still held a `tool_use` with no
	 * result. Runs at most once per session: the SDK reports one ending several times, and a repair
	 * loop would only repeat the same deterministic failure.
	 *
	 * The work happens in the background (the caller is a synchronous failure path), registered as
	 * the task's in-flight start so a message typed in the same moment waits for it instead of
	 * dispatching into the session that is being retired.
	 */
	private startInterruptedToolCallRecovery(
		taskId: string,
		entry: ClineTaskSessionEntry,
		previousWarningMessage: string | null | undefined,
	): void {
		if (this.interruptedToolCallNoticeTaskIds.has(taskId)) {
			return;
		}
		this.interruptedToolCallNoticeTaskIds.add(taskId);
		const recovery = this.recoverInterruptedToolCallTurn(taskId, entry, previousWarningMessage);
		this.taskStartInFlight.set(taskId, recovery);
		void recovery.finally(() => {
			if (this.taskStartInFlight.get(taskId) === recovery) {
				this.taskStartInFlight.delete(taskId);
			}
		});
	}

	private async recoverInterruptedToolCallTurn(
		taskId: string,
		entry: ClineTaskSessionEntry,
		previousWarningMessage: string | null | undefined,
	): Promise<void> {
		await this.retireInterruptedToolCallSession(taskId);

		const snapshot = await this.sessionRuntime.readPersistedTaskSession(taskId).catch(() => null);
		const repaired = snapshot ? repairDanglingToolCalls(snapshot.messages) : null;
		const discardedCount = Math.max(1, repaired?.discardedToolCallIds.length ?? 0);
		const prompt = this.lastDispatchedPromptByTaskId.get(taskId)?.trim() ?? "";
		const canResume =
			prompt.length > 0 &&
			!this.interruptedToolCallRecoveredTaskIds.has(taskId) &&
			this.sessionRuntime.canRestartTaskSession(taskId);

		const notice = canResume
			? formatInterruptedToolCallRecoveryNotice(discardedCount)
			: formatInterruptedToolCallRepairNotice(discardedCount);
		const note = createMessage(taskId, "system", notice);
		entry.messages.push(note);
		this.emitMessage(taskId, note);
		this.emitSummary(
			updateSummary(entry, {
				// The terminal error already replaced the summary's warning with the raw AI SDK text;
				// the notice replaces that, and the earlier warning (a rebuilt worktree, say) survives.
				warningMessage: joinSessionWarningMessages(previousWarningMessage, notice),
			}),
		);
		if (!canResume) {
			// Nothing to resume (a restore or a resume dispatches no turn): the repaired history is
			// what makes the next message the user types work.
			return;
		}

		this.interruptedToolCallRecoveredTaskIds.add(taskId);
		const mode: RuntimeTaskSessionMode = entry.summary.mode ?? "act";
		clearActiveTurnState(entry);
		this.markTaskSessionRunning(entry, mode);
		try {
			// The prompt is dispatched as this turn's own input. The repaired history is a copy of
			// the session's, so the model's context may carry the same user text twice for this turn
			// (the SDK persists the prompt before the model call); the transcript still shows one.
			await this.sessionRuntime.restartTaskSession({
				taskId,
				prompt,
				mode,
				...(repaired && repaired.messages.length > 0 ? { initialMessages: repaired.messages } : {}),
			});
		} catch (error) {
			const message = toErrorMessage(error);
			const failure = `Kanban repaired the interrupted tool call, but could not resume the request: ${message}. Send a message to continue.`;
			const failureNote = createMessage(taskId, "system", failure);
			entry.messages.push(failureNote);
			this.emitMessage(taskId, failureNote);
			clearActiveTurnState(entry);
			this.emitSummary(
				updateSummary(entry, {
					state: "awaiting_review",
					reviewReason: "error",
					lastOutputAt: now(),
					lastHookAt: now(),
					warningMessage: failure,
					latestHookActivity: {
						activityText: "Recovery failed",
						toolName: null,
						toolInputSummary: null,
						finalMessage: failure,
						hookEventName: "agent_error",
						notificationType: null,
						source: "cline-sdk",
					},
				}),
			);
		}
	}

	/**
	 * Ends a session whose history cannot be sent to a provider any more. This is the *runtime*
	 * stop: it clears the binding without writing a summary, so the board does not read it as a
	 * deliberate stop and move the card to Done. The next message therefore cold-starts from the
	 * repaired persisted history.
	 */
	private async retireInterruptedToolCallSession(taskId: string): Promise<void> {
		const pending = this.interruptedToolCallRetirementByTaskId.get(taskId);
		if (pending) {
			return pending;
		}
		const retirement = (async () => {
			this.clearPendingTurnCancel(taskId);
			this.clearSteerReceipts(taskId);
			await this.sessionRuntime.stopTaskSession(taskId).catch(() => null);
		})().finally(() => {
			this.interruptedToolCallRetirementByTaskId.delete(taskId);
		});
		this.interruptedToolCallRetirementByTaskId.set(taskId, retirement);
		return retirement;
	}

	private clearInterruptedToolCallState(taskId: string): void {
		this.interruptedToolCallNoticeTaskIds.delete(taskId);
		this.interruptedToolCallRecoveredTaskIds.delete(taskId);
		this.lastDispatchedPromptByTaskId.delete(taskId);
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
					timer = setTimeout(resolve, DEFAULT_START_IN_FLIGHT_TIMEOUT_MS);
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
			this.lastDispatchedPromptByTaskId.set(taskId, receipt.prompt);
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
		// A turn that is starting has answered the last question (a send is only accepted once its
		// allowance exists), and it starts with a fresh repeat window.
		entry.recentToolSignatures = undefined;
		this.guardStopTaskIds.delete(entry.summary.taskId);
		const summary = updateSummary(entry, {
			state: "running",
			mode,
			reviewReason: null,
			warningMessage: null,
			pendingGuard: null,
			// The agent-time clock is armed by the turn's first model request, not by the dispatch
			// (see `armTurnTimingPatch`): a cold start is not agent work.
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

	/** Dispatches one input, compacting first when it cannot fit and recovering if it still cannot. */
	private async dispatchTaskInputAfterOverflowRetry(input: {
		taskId: string;
		prompt: string;
		mode: RuntimeTaskSessionMode;
		images?: RuntimeTaskImage[];
		delivery?: ClineSdkPromptDelivery;
		/**
		 * The caller saw no turn in flight when it decided to send, so the history may be rewritten
		 * first. A steer joins a running turn and can never qualify.
		 */
		preCompact?: boolean;
	}): Promise<{ result: unknown; warnings?: string[] }> {
		if (input.preCompact) {
			await this.compactBeforeDispatchIfOverBudget(input.taskId);
		}
		try {
			return await this.dispatchResolvedTaskInput(input);
		} catch (error) {
			const recovered = await this.recoverFromContextOverflow({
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

	/**
	 * Compacts **before** the request goes out when the last measured prompt is already past the
	 * trigger.
	 *
	 * The SDK's pre-turn compaction cannot be relied on for this: it weighs `chars / 4` of the
	 * messages alone, ignoring the system prompt and the tool schemas the provider also charges, so a
	 * prompt that is really at 98 % of its budget can estimate well under a 85 % trigger. The one
	 * number Kanban trusts is the prompt size the provider itself reported last time, so that is what
	 * this guard answers to. A failed compaction attempt is not fatal — the turn is dispatched
	 * unchanged and the overflow recovery takes it from there.
	 */
	private async compactBeforeDispatchIfOverBudget(taskId: string): Promise<void> {
		const entry = this.messageRepository.getTaskEntry(taskId);
		const compaction = this.compactionByTaskId.get(taskId);
		if (!entry || !compaction?.enabled) {
			return;
		}
		// The caller decides whether a turn may be interrupted (see `preCompact`): by now the summary
		// already reads `running` for the input being dispatched.
		const measured = this.resolveMeasuredPromptTokens(entry);
		if (measured === null) {
			return;
		}
		const trigger = resolveCompactionTriggerTokens(
			compaction.contextWindowTokens ?? null,
			compaction.thresholdRatio ?? null,
		);
		if (trigger === null || measured < trigger) {
			return;
		}
		const compacted = await this.compactTaskConversation(taskId, entry, { prompt: "", reason: "proactive" });
		if (compacted) {
			return;
		}
		// Nothing could be shortened, and the request is going out anyway. Saying so turns a later
		// provider rejection into an explained event instead of a mystery.
		this.emitSummary(
			updateSummary(entry, {
				warningMessage: joinSessionWarningMessages(
					entry.summary.warningMessage,
					`This conversation measured ${formatTokenCount(measured)} tokens against a ${formatTokenCount(trigger)} compaction trigger, but nothing in it could be shortened, so the request was sent unchanged.`,
				),
			}),
		);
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
		// A repair already scheduled for this task is the session that should take this input; it is
		// registered as an in-flight start so a fast send does not dispatch into the dying session.
		await this.awaitInFlightStart(input.taskId);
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

	/**
	 * Recovers a turn the provider refused for context size by compacting and retrying it once.
	 *
	 * Both overflow shapes reach here: a dispatch that rejected, and — the shape that used to be
	 * missed — a dispatch that *resolved* with the failure, because the AI SDK reports an interactive
	 * run failure either way. Without the second path an overflow simply ended the turn.
	 */
	private async recoverFromContextOverflow(input: {
		taskId: string;
		prompt: string;
		mode: RuntimeTaskSessionMode;
		images?: RuntimeTaskImage[];
		error: unknown;
	}): Promise<{ result: unknown; warnings?: string[] } | null> {
		if (!isContextOverflowError(input.error)) {
			return null;
		}
		const entry = this.messageRepository.getTaskEntry(input.taskId);
		if (!entry) {
			return null;
		}
		// A provider that just refused the request outranks any estimate: this compaction happens
		// whether or not our own yardstick thinks the conversation is small enough.
		return await this.compactTaskConversation(input.taskId, entry, {
			prompt: input.prompt,
			mode: input.mode,
			images: input.images,
			reason: "overflow",
			force: true,
		});
	}

	/**
	 * Rewrites a task's persisted conversation into its compacted tail and restarts the session on it.
	 *
	 * Shared by the pre-flight guard, the overflow recovery and the "Compact now" button, so all three
	 * drop history the same way and say the same thing. `prompt` is the turn the caller wanted to run
	 * (empty for a plain compaction); it rides on the restarted session as its input.
	 *
	 * `force` is the caller's decision, not ours: a click, or a provider that just rejected the
	 * request, outranks an estimate — which is the whole reason this path exists.
	 */
	private async compactTaskConversation(
		taskId: string,
		entry: ClineTaskSessionEntry,
		input: {
			prompt: string;
			mode?: RuntimeTaskSessionMode;
			images?: RuntimeTaskImage[];
			reason: "proactive" | "overflow" | "manual";
			force?: boolean;
		},
	): Promise<{ result: unknown; warnings?: string[]; report: ContextCompactionReport } | null> {
		const snapshot = await this.sessionRuntime.readPersistedTaskSession(taskId).catch(() => null);
		const target = this.resolveCompactionTargetTokens(taskId);
		const measured = this.resolveMeasuredPromptTokens(entry);
		const report = compactPersistedMessagesForContextOverflow(snapshot?.messages ?? [], {
			...(target === null ? {} : { maxRetainedTokens: target }),
			...(measured === null ? {} : { measuredPromptTokens: measured }),
			...(input.force ? { force: true } : {}),
		});
		if (!report) {
			return null;
		}

		// Rewriting history needs seconds of stop + start, and until now that looked exactly like a
		// hang. The activity line the composer and the card already render is what says otherwise.
		this.emitSummary(
			updateSummary(entry, {
				lastHookAt: now(),
				latestHookActivity: {
					activityText: "Compacting context",
					toolName: null,
					toolInputSummary: null,
					finalMessage: null,
					hookEventName: "auto_compaction",
					notificationType: null,
					source: "kanban",
				},
			}),
		);
		const mode: RuntimeTaskSessionMode = input.mode ?? entry.summary.mode ?? "act";
		await this.sessionRuntime.stopTaskSession(taskId).catch(() => null);
		const restartedSession = await this.sessionRuntime.restartTaskSession({
			taskId,
			prompt: input.prompt,
			mode,
			...(input.images ? { images: input.images } : {}),
			initialMessages: report.messages,
		});
		this.noteContextCompaction(taskId, entry, input.reason, report);
		return {
			result: restartedSession.result,
			warnings: restartedSession.warnings,
			report,
		};
	}

	/**
	 * The prompt size the provider reported for this conversation, when it reported one.
	 *
	 * A rejected request reports no usage at all, so the ceiling it named is the only figure left —
	 * and it is the ceiling that was exceeded, which is measurement enough to justify compacting.
	 */
	private resolveMeasuredPromptTokens(entry: ClineTaskSessionEntry): number | null {
		const measured = entry.summary.contextTokens;
		if (typeof measured === "number" && Number.isFinite(measured) && measured > 0) {
			return Math.floor(measured);
		}
		const limitHit = entry.summary.contextLimitHit?.limit;
		return typeof limitHit === "number" && Number.isFinite(limitHit) && limitHit > 0 ? Math.floor(limitHit) : null;
	}

	/** What the compacted conversation should aim at: a configurable share of the trigger. */
	private resolveCompactionTargetTokens(taskId: string): number | null {
		const compaction = this.compactionByTaskId.get(taskId);
		const trigger = resolveCompactionTriggerTokens(
			compaction?.contextWindowTokens ?? null,
			compaction?.thresholdRatio ?? null,
		);
		if (trigger === null) {
			return null;
		}
		// Aim below the trigger so the next request does not trip the same guard again. The share is
		// configurable without a UI (`~/.cline/kanban/compaction.json`); "keep more" is never a
		// reduction, so an unset or out-of-band value falls back to the default.
		const ratio = normalizeCompactionRetentionRatio(compaction?.retentionRatio ?? null);
		return Math.max(1, Math.floor(trigger * ratio));
	}

	/**
	 * Tells the user what happened, records the statistics and forgets the measured prompt size.
	 *
	 * The old figure described a conversation that no longer exists, so the meter would keep showing
	 * it (and keep the pre-flight guard tripping) until the next request reports its own. Clearing it
	 * says "unknown until the next request" instead of inventing a number — and the next usage event
	 * fills in the *measured* after-size on `lastCompaction`, which is the only honest saving we can
	 * report.
	 */
	private noteContextCompaction(
		taskId: string,
		entry: ClineTaskSessionEntry,
		reason: RuntimeTaskCompactionStats["reason"],
		report: ContextCompactionReport,
	): void {
		const measuredBefore = this.resolveMeasuredPromptTokens(entry);
		const previous = entry.summary.lastCompaction ?? null;
		const note = createMessage(taskId, "system", describeCompactionNote(reason, report, measuredBefore));
		entry.messages.push(note);
		this.emitMessage(taskId, note);
		this.emitSummary(
			updateSummary(entry, {
				contextTokens: null,
				contextTokensAt: null,
				contextLimitHit: null,
				lastCompaction: {
					count: (previous?.count ?? 0) + 1,
					at: now(),
					reason,
					measuredBefore,
					measuredAfter: null,
					savedTokensTotal: previous?.savedTokensTotal ?? 0,
				},
			}),
		);
	}

	async startTaskSession(request: StartClineTaskSessionRequest): Promise<RuntimeTaskSessionSummary> {
		const existing = this.messageRepository.getTaskEntry(request.taskId);
		const resting = existing?.summary.state === "running" || existing?.summary.state === "awaiting_review";
		if (existing && resting) {
			// A restart from Done always rebuilds the entry: the card was retired, and its persisted
			// transcript and carried spend are the point of the restore. Opening a prong rebuilds it
			// too — the conversation being opened is not the one the entry is holding.
			const rebuildsEntry = request.resumeFromTrash === true || request.rebuildFromHistory === true;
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
		// The repository (not the worktree) is what the time-tracking store keys its record by, so
		// remember it while the start request still carries it.
		const repoPath = request.workspacePath?.trim() ?? "";
		if (repoPath.length > 0 && !isHomeAgentSessionId(request.taskId)) {
			this.repoPathByTaskId.set(request.taskId, repoPath);
		}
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
		// A restored card used to lose its committed/pushed checks: the previous summary is gone after
		// Done or a restart, so the durable land record is the fallback. Without this the chips went
		// grey again on resurrection.
		if (!carriedSummary.lastLand) {
			const recordedLand = await readTaskLandResult(request.taskId).catch(() => null);
			if (recordedLand) {
				carriedSummary.lastLand = toLastLand(recordedLand.result, recordedLand.recordedAt);
			}
		}

		// The conversation graph travels with the task, and an opening prong may bring its own (a
		// fork appends one, a prune drops some). A conversation that never had one starts with its
		// first prong, so every later surface has an id to point at.
		const carriedProngs = request.prongs ?? resolveTaskProngs(previousSummary);
		const installedProngs = carriedProngs.length > 0 ? carriedProngs : [createInitialProng(now())];
		const requestedProng = request.prongId
			? installedProngs.find((prong) => prong.id === request.prongId)
			: undefined;
		const activeProng = requestedProng ?? resolveActiveProng(previousSummary, installedProngs) ?? installedProngs[0];
		const activeProngId = activeProng?.id ?? installedProngs[0]?.id ?? "";
		const prongSummary: Partial<RuntimeTaskSessionSummary> = {
			prongs: installedProngs,
			activeProngId,
			// Replacing the conversation invalidates the old turns' diffs: the Changes view would
			// otherwise offer "last turn" for a turn this conversation no longer contains.
			...(request.clearTurnCheckpoints ? { latestTurnCheckpoint: null, previousTurnCheckpoint: null } : {}),
			// A guard question belongs to the turn that was stopped, and that turn is not part of the
			// conversation being opened. Carried, it would ask the user to approve spending on a turn
			// that no longer exists (`spendGuardStep` stays: it describes the task's allowance).
			...(request.prongId ? { pendingGuard: null } : {}),
		};
		// The conversation to start on: whatever persisted session was resumed, or the history the
		// caller cut for a prong. Not both — a prong is already the resolved copy.
		const historyMessages = persistedResumeSnapshot?.messages ?? request.initialMessages ?? null;

		const entry = historyMessages
			? createTaskEntryFromPersistedSession(request.taskId, historyMessages, {
					state: initialState,
					mode: resolvedMode,
					workspacePath: request.cwd,
					startedAt: now(),
					lastOutputAt: now(),
					reviewReason: initialReviewReason,
					...carriedSpend,
					...carriedSummary,
					...prongSummary,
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
						...prongSummary,
					},
					messages: [],
					activeAssistantMessageId: null,
					activeReasoningMessageId: null,
					toolMessageIdByToolCallId: new Map<string, string>(),
					toolInputByToolCallId: new Map<string, unknown>(),
					suppressedToolCallIds: new Set<string>(),
				} satisfies ClineTaskSessionEntry);
		// The meter shows the model's real window; `compaction.contextWindowTokens` may be smaller
		// on purpose (prompt + reserved output is what the provider counts).
		const summaryContextWindow = request.contextWindowTokens ?? request.compaction?.contextWindowTokens ?? null;
		if (summaryContextWindow !== null) {
			entry.summary = { ...entry.summary, contextWindowTokens: summaryContextWindow };
		}
		const summaryContextBudget = request.contextBudgetTokens ?? request.compaction?.contextWindowTokens ?? null;
		if (summaryContextBudget !== null) {
			entry.summary = { ...entry.summary, contextBudgetTokens: summaryContextBudget };
		}
		// The pre-flight guard and the overflow recovery both answer to this config, so it outlives
		// the start: a send minutes later must not fall back to guessing.
		if (request.compaction) {
			this.compactionByTaskId.set(request.taskId, request.compaction);
		}
		this.overflowRecoveredTaskIds.delete(request.taskId);
		this.messageRepository.setTaskEntry(request.taskId, entry);
		this.clearPendingTurnCancel(request.taskId);
		this.clearSteerReceipts(request.taskId);
		this.guardStopTaskIds.delete(request.taskId);
		// A fresh session starts with a clean slate for the tool-call repair bookkeeping.
		this.clearInterruptedToolCallState(request.taskId);
		// The launch turn is plan-only when the card asks for a plan first: it is told not to modify
		// files, so it cannot commit or push anything and must not claim it did (see the adapter).
		if (request.startInPlanMode) {
			this.planOnlyTurnTaskIds.add(request.taskId);
		} else {
			this.planOnlyTurnTaskIds.delete(request.taskId);
		}

		// A cold start is a turn too. The guard gate used to live only in `sendTaskSessionInput`, so
		// the first message after a restart (or after the workspace's service was recreated) walked
		// straight past an unanswered question: it dispatched, and the stale `pendingGuard` it
		// carried then suppressed both guard triggers for that whole turn. Refusing here is the same
		// refusal a send gets, and it leaves the question on the summary for the composer to answer.
		if (!request.resumeFromTrash && (normalizedPrompt.length > 0 || hasRequestImages)) {
			const blocked = this.resolveBlockedGuard(entry.summary);
			if (blocked) {
				this.refuseTurnForGuard(entry, blocked);
			}
		}

		if (!request.resumeFromTrash && (normalizedPrompt.length > 0 || hasRequestImages)) {
			const message = createMessage(request.taskId, "user", normalizedPrompt, request.images);
			entry.messages.push(message);
			this.emitMessage(request.taskId, message);
			const runningSummary = updateSummary(entry, {
				state: "running",
				reviewReason: null,
				// A turn that has started has answered the question; a `pendingGuard` left beside
				// `running` would switch the spend and repeat triggers off for that turn.
				pendingGuard: null,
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
				// A launch turn is a dispatched prompt too: if the AI SDK refuses to build it, the
				// recovery re-sends this text rather than leaving the card idle. A restore/resume
				// carries no prompt at all, and must stay idle so the user can type.
				if (request.prompt.trim().length > 0) {
					this.lastDispatchedPromptByTaskId.set(request.taskId, runtimePrompt);
				}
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
				// One seam for both context layers (memory: machine-wide then repo-local; then the
				// skills index), so a session can never pick up one without the other.
				const memoryPrompt = await resolveSessionContextInjection({
					repoPath: request.workspacePath,
					cwd: request.cwd,
				});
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
				// Links are project-level and the grants are task-level, so the contract can say
				// both: which projects already belong here, and which of them this task may use.
				const linkedProjectLinks =
					request.workspacePath && !isHomeAgentSessionId(request.taskId)
						? await loadLinkedProjectLinks(request.workspacePath).catch(() => [])
						: [];
				// The agent states what a handoff will do when it gives the user a link, so the
				// policy is part of the contract rather than something it has to assume.
				const handoffSettings = request.workspacePath
					? await loadLinkedProjectHandoffSettingsForRepo(request.workspacePath).catch(() => undefined)
					: undefined;
				const worktreeContract = buildTaskWorktreeContract({
					worktreePath: request.cwd,
					repoPath: request.workspacePath ?? null,
					baseRef: request.baseRef ?? "",
					linkedCheckouts,
					linkedProjects: linkedProjectLinks.map((link) => ({
						label: link.label,
						projectName: link.projectName,
						granted: linkedCheckouts.some((checkout) => checkout.label === link.label),
					})),
					...(handoffSettings ? { handoffSettings } : {}),
				});
				if (worktreeContract) {
					systemPrompt = `${systemPrompt}\n\n${worktreeContract}`;
				}

				const startResult = await this.sessionRuntime.startTaskSession({
					taskId: request.taskId,
					cwd: request.cwd,
					prompt: runtimePrompt,
					taskTitle: request.taskTitle,
					initialMessages: historyMessages ?? undefined,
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
					...(request.workspacePath ? { workspacePath: request.workspacePath } : {}),
					...(request.baseRef ? { baseRef: request.baseRef } : {}),
					onTaskLandResult: (result) => {
						this.recordTaskLandOutcome(request.taskId, result);
					},
					onTaskLandReview: (review) => {
						this.setLastAutoReview(request.taskId, review);
					},
				});
				// The session that now holds this prong's history. A prong is a conversation, not a
				// session: reopening it later replays exactly this history into yet another session,
				// which is why the pointer is refreshed on every start rather than trusted.
				this.emitSummary(
					updateSummary(entry, {
						prongs: withProngSession(
							entry.summary.prongs ?? installedProngs,
							activeProngId,
							startResult.sessionId,
						),
						activeProngId,
					}),
				);
				const warningMessage = formatStartWarnings(startResult.warnings);
				if (warningMessage) {
					this.emitSummary(
						updateSummary(entry, {
							// The worktree note may already be set; a repaired conversation must not hide it.
							warningMessage: joinSessionWarningMessages(entry.summary.warningMessage, warningMessage),
						}),
					);
				}

				const initialAgentText = readAgentResultText(startResult.result);
				if (initialAgentText) {
					if (isGenericProviderErrorMessage(initialAgentText)) {
						// A failed launch turn can *resolve* with the provider wrapper as its result
						// text. Recording it as assistant prose hides the detail Kanban captured and
						// reads as if the model had said "Provider returned error" itself.
						this.applyTaskFailure(
							request.taskId,
							entry,
							"start",
							initialAgentText,
							this.providerErrorDetailByTaskId.get(request.taskId) ?? null,
						);
						return;
					}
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
		this.clearTaskQueuedTurn(taskId);
		this.clearSteerReceipts(taskId);
		this.clearInterruptedToolCallState(taskId);
		// The question the guard asked outlives the session (it is on the summary), but a fresh
		// evaluation must be allowed to happen if the card is reopened.
		this.guardStopTaskIds.delete(taskId);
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
		this.clearTaskQueuedTurn(taskId);
		this.clearSteerReceipts(taskId);
		this.clearInterruptedToolCallState(taskId);
		this.guardStopTaskIds.delete(taskId);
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
		// A pause is the user taking the turn back, so the queued message must not fire after it.
		this.clearTaskQueuedTurn(taskId);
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

	/** Current guard settings, cached for a few seconds so the token path stays a memory read. */
	private readTurnGuardSettings(): TurnGuardSettings {
		const cached = this.turnGuardSettingsCache;
		if (cached && now() - cached.loadedAt < TURN_GUARD_SETTINGS_TTL_MS) {
			return cached.settings;
		}
		const settings = loadTurnGuardSettings();
		this.turnGuardSettingsCache = { loadedAt: now(), settings };
		return settings;
	}

	/**
	 * The stop itself, shared by both triggers.
	 *
	 * The pending state is written **before** the abort: the terminal events that follow settle the
	 * turn, and a summary that settled without the question would leave a stopped card with nothing
	 * to click. The abort is the same machinery a Pause uses (`markTurnCancelPending` +
	 * `abortTaskSession`), so the SDK's own "aborted" reports are read as a cancel and the card stays
	 * in its column — `interrupted` is reserved for a deliberate stop.
	 */
	private stopTurnForGuard(taskId: string, entry: ClineTaskSessionEntry, pending: RuntimeTaskGuardPending): void {
		if (this.guardStopTaskIds.has(taskId) || entry.summary.pendingGuard) {
			return;
		}
		this.guardStopTaskIds.add(taskId);
		this.markTurnCancelPending(taskId, this.turnSettleTracker.turnEndCount(taskId));
		const activityText = describeGuardPending(pending);
		this.emitSummary(
			updateSummary(entry, {
				state: "idle",
				reviewReason: null,
				pendingGuard: pending,
				lastOutputAt: now(),
				lastHookAt: now(),
				latestHookActivity: {
					activityText,
					toolName: pending.kind === "repeat" ? pending.toolName : null,
					toolInputSummary: pending.kind === "repeat" ? pending.detail : null,
					finalMessage: activityText,
					hookEventName: "turn_guard",
					notificationType: null,
					source: "kanban",
				},
			}),
		);
		void this.sessionRuntime.abortTaskSession(taskId).catch(() => undefined);
	}

	/**
	 * The spend trigger, evaluated where the measured total moves.
	 *
	 * Two number compares per event: a turn that has not just spent more cannot have crossed a step,
	 * so nothing else runs on the token path.
	 */
	private maybeStopTurnForSpendGuard(
		taskId: string,
		entry: ClineTaskSessionEntry,
		previousSummary: RuntimeTaskSessionSummary,
	): void {
		if (entry.summary.state !== "running" || entry.summary.pendingGuard) {
			return;
		}
		const currentSpendUsd = resolveTaskSpendUsd(entry.summary);
		if (currentSpendUsd === null) {
			return;
		}
		const previousSpendUsd = resolveTaskSpendUsd(previousSummary);
		if (previousSpendUsd !== null && currentSpendUsd <= previousSpendUsd) {
			return;
		}
		const check = resolveSpendGuardCheck({ summary: entry.summary, settings: this.readTurnGuardSettings() });
		if (!check?.blocked) {
			return;
		}
		this.stopTurnForGuard(taskId, entry, {
			kind: "spend",
			limitUsd: check.limitUsd,
			spentUsd: check.spentUsd,
			at: now(),
		});
	}

	/**
	 * What a *new* turn would have to answer before it may spend one more request. An unresolved
	 * question wins over a fresh calculation: the user has already been asked, and re-deriving a
	 * slightly different limit would only make the dialog move under them.
	 */
	private resolveBlockedGuard(summary: RuntimeTaskSessionSummary): RuntimeTaskGuardPending | null {
		const existing = summary.pendingGuard ?? null;
		if (existing) {
			return existing;
		}
		const check = resolveSpendGuardCheck({ summary, settings: this.readTurnGuardSettings() });
		if (!check?.blocked) {
			return null;
		}
		return { kind: "spend", limitUsd: check.limitUsd, spentUsd: check.spentUsd, at: now() };
	}

	/**
	 * Refuses a turn because a guard question is unanswered, and says so on the card.
	 *
	 * One refusal for both dispatch seams: a send that is refused and a cold start that is refused
	 * must leave the same thing behind — the question on the summary (so the composer row can offer
	 * the confirmation), the line the card shows, and an error the caller reports. Nothing is
	 * dispatched, so no request is paid for. A summary that was about to read `running` (a launch
	 * turn is created in that state) settles to `idle`; every other state is left as it stands, so a
	 * card waiting for review keeps its review line.
	 */
	private refuseTurnForGuard(entry: ClineTaskSessionEntry, blocked: RuntimeTaskGuardPending): never {
		const message = describeGuardBlocked(blocked);
		this.emitSummary(
			updateSummary(entry, {
				...(entry.summary.state === "running" ? { state: "idle" as const, reviewReason: null } : {}),
				pendingGuard: blocked,
				lastHookAt: now(),
				...guardActivityPatch(
					message,
					blocked.kind === "repeat" ? blocked.toolName : null,
					blocked.kind === "repeat" ? blocked.detail : null,
				),
			}),
		);
		throw new Error(message);
	}

	confirmTaskGuard(taskId: string): RuntimeTaskGuardConfirmResponse {
		const entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry) {
			return { ok: false, summary: null, grantedLimitUsd: null, error: "This task has no session." };
		}
		const pending = entry.summary.pendingGuard ?? null;
		if (!pending) {
			return {
				ok: false,
				summary: cloneSummary(entry.summary),
				grantedLimitUsd: null,
				error: "Nothing is waiting for confirmation.",
			};
		}
		this.guardStopTaskIds.delete(taskId);
		const settings = this.readTurnGuardSettings();
		let grantedLimitUsd: number | null = null;
		if (pending.kind === "spend") {
			// Never lower the step: a smaller `spendEveryUsd` since the question was asked must not
			// leave the task blocked again on the very spend that was just approved.
			const step = Math.max(
				resolveSpendGuardStep(entry.summary),
				nextSpendGuardStep(pending.spentUsd, settings.spendEveryUsd),
			);
			grantedLimitUsd = step * settings.spendEveryUsd;
			this.emitSummary(
				updateSummary(entry, {
					spendGuardStep: step,
					pendingGuard: null,
					lastHookAt: now(),
					...guardActivityPatch(describeGuardGranted(pending, grantedLimitUsd), null, null),
				}),
			);
		} else {
			// The history is what re-arms the repeat trigger: a fresh window means another
			// `repeatThreshold` identical calls before the guard asks again.
			entry.recentToolSignatures = undefined;
			this.emitSummary(
				updateSummary(entry, {
					pendingGuard: null,
					lastHookAt: now(),
					...guardActivityPatch(describeGuardGranted(pending, null), null, null),
				}),
			);
		}
		return {
			ok: true,
			summary: cloneSummary(entry.summary),
			grantedLimitUsd,
		};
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
		// Checked before the transcript is touched and before a cold start can reopen a session: a
		// card whose allowance is spent must not spend one more request while the user has not
		// answered. Only a turn that is not already running is gated — a steered reply joins a turn
		// whose spend the in-flight check is already watching.
		if (entry.summary.state !== "running") {
			const blocked = this.resolveBlockedGuard(entry.summary);
			if (blocked) {
				this.refuseTurnForGuard(entry, blocked);
			}
		}
		// Any input the session actually takes consumes a pending auto-send: the arm belongs to the
		// message in the composer, and it has now been superseded by this one.
		this.clearTaskQueuedTurn(taskId);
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
			// Captured before this input is dispatched: once the summary reads `running`, nothing can
			// tell that no turn was live a moment ago, and only a turn that starts fresh may have its
			// history rewritten underneath it.
			const preCompact =
				delivery !== "steer" &&
				(entry.summary.state === "idle" || entry.summary.state === "awaiting_review") &&
				this.compactionByTaskId.get(taskId)?.enabled === true;
			if (delivery === "steer") {
				// The turn keeps running, so its streaming message ids and activity line stay:
				// the reply is already visible above and the agent picks it up on its next step.
				this.emitSummary(
					updateSummary(entry, {
						state: "running",
						mode: effectiveMode,
						// A live turn has no unanswered question: see `markTaskSessionRunning`.
						pendingGuard: null,
						lastOutputAt: now(),
					}),
				);
			} else {
				clearActiveTurnState(entry);
				this.markTaskSessionRunning(entry, effectiveMode);
			}
			this.providerErrorDetailByTaskId.delete(taskId);
			// A new turn of its own gets its own overflow attempt; a steer is part of the running one.
			if (delivery !== "steer") {
				this.overflowRecoveredTaskIds.delete(taskId);
			}
			const assistantCountBeforeSend = entry.messages.filter((message) => message.role === "assistant").length;
			void (async () => {
				const runtimeSetup = await this.ensureRuntimeSetup(entry.summary.workspacePath ?? "");
				const resolvedPrompt = runtimeSetup.resolvePrompt(normalized);
				// Kept so a turn the AI SDK never built can be resumed with the text it lost.
				this.lastDispatchedPromptByTaskId.set(taskId, resolvedPrompt);
				const dispatch = this.dispatchTaskInputAfterOverflowRetry({
					taskId,
					prompt: resolvedPrompt,
					mode: effectiveMode,
					images,
					...(delivery ? { delivery } : {}),
					...(preCompact ? { preCompact: true } : {}),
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
								warningMessage: joinSessionWarningMessages(entry.summary.warningMessage, warningMessage),
							}),
						);
					}
					const agentText = readAgentResultText(result);
					if (agentText) {
						if (isGenericProviderErrorMessage(agentText)) {
							// A failed run can *resolve* with the provider's wrapper as its result text
							// (the AI SDK reports an interactive run failure either way). Treat it as
							// the failure it is, so the summary keeps the detail Kanban captured and
							// "Provider returned error" never lands in the transcript as model prose.
							this.applyTaskFailure(
								taskId,
								entry,
								"send",
								agentText,
								this.providerErrorDetailByTaskId.get(taskId) ?? null,
							);
							return;
						}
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
			// A turn is live now, so no guard question can still be waiting on this task.
			pendingGuard: null,
			lastOutputAt: now(),
		});
		this.emitSummary(summary);
		return summary;
	}

	async compactTaskSession(taskId: string): Promise<RuntimeTaskContextCompactResponse> {
		const entry = this.messageRepository.getTaskEntry(taskId);
		const measuredTokens = entry ? this.resolveMeasuredPromptTokens(entry) : null;
		const triggerTokens = entry ? this.resolveCompactionTriggerTokens(taskId) : null;
		if (!entry) {
			return { ok: false, summary: null, outcome: "no_history" };
		}
		if (entry.summary.state === "running") {
			// The history is being read by an in-flight request; rewriting it under the agent would
			// hand it a conversation it never produced.
			return { ok: false, summary: cloneSummary(entry.summary), outcome: "session_busy" };
		}
		try {
			// A click is the decision, not a question: the ladder runs regardless of what the
			// char-based estimate thinks, and reports what it could actually do.
			const compacted = await this.compactTaskConversation(taskId, entry, {
				prompt: "",
				reason: "manual",
				force: true,
			});
			if (!compacted) {
				const hasHistory = Boolean(await this.sessionRuntime.readPersistedTaskSession(taskId).catch(() => null));
				return {
					ok: false,
					summary: cloneSummary(entry.summary),
					outcome: hasHistory ? "nothing_reducible" : "no_history",
					...(measuredTokens === null ? {} : { measuredTokens }),
					...(triggerTokens === null ? {} : { triggerTokens }),
				};
			}
			const summary = updateSummary(entry, { state: "idle", reviewReason: null, lastOutputAt: now() });
			this.emitSummary(summary);
			return {
				ok: true,
				summary: cloneSummary(summary),
				outcome: "compacted",
				...(measuredTokens === null ? {} : { measuredTokens }),
				...(triggerTokens === null ? {} : { triggerTokens }),
			};
		} catch (error) {
			return {
				ok: false,
				summary: cloneSummary(entry.summary),
				outcome: "failed",
				error: toErrorMessage(error),
			};
		}
	}

	/** The measured prompt at which Kanban's own guard compacts; null when the config is unknown. */
	private resolveCompactionTriggerTokens(taskId: string): number | null {
		const compaction = this.compactionByTaskId.get(taskId);
		return resolveCompactionTriggerTokens(
			compaction?.contextWindowTokens ?? null,
			compaction?.thresholdRatio ?? null,
		);
	}

	async forkTaskSession(input: {
		taskId: string;
		messageId: string;
		text: string;
		launch: TaskProngLaunchRequest;
	}): Promise<RuntimeTaskChatForkResponse> {
		const entry = this.messageRepository.getTaskEntry(input.taskId);
		if (entry?.summary.state === "running") {
			return { ok: false, summary: cloneSummary(entry.summary), outcome: "session_busy" };
		}
		const cut = await this.resolveConversationCut(input.taskId, input.messageId);
		if (!cut.ok) {
			return { ok: false, summary: entry ? cloneSummary(entry.summary) : null, outcome: cut.reason };
		}
		const previousSummary = entry?.summary ?? input.launch.previousTaskSummary ?? null;
		const prongs = resolveTaskProngs(previousSummary);
		const parent = resolveActiveProng(previousSummary, prongs);
		if (!parent) {
			return { ok: false, summary: entry ? cloneSummary(entry.summary) : null, outcome: "no_history" };
		}
		const forked = appendForkProng({
			prongs,
			parent,
			forkedAtUserTurn: cut.userTurn,
			label: buildProngLabel(normalizeUserTurnText(input.text)),
			at: now(),
		});
		try {
			const summary = await this.openTaskProng({
				taskId: input.taskId,
				launch: input.launch,
				prongs: forked.prongs,
				activeProngId: forked.prong.id,
				keptMessages: cut.keptMessages,
				prompt: input.text,
				clearTurnCheckpoints: false,
			});
			return { ok: true, summary, outcome: "forked" };
		} catch (error) {
			return {
				ok: false,
				summary: entry ? cloneSummary(entry.summary) : null,
				outcome: "failed",
				error: toErrorMessage(error),
			};
		}
	}

	async switchTaskProng(input: {
		taskId: string;
		prongId: string;
		launch: TaskProngLaunchRequest;
	}): Promise<RuntimeTaskChatProngSwitchResponse> {
		const entry = this.messageRepository.getTaskEntry(input.taskId);
		if (entry?.summary.state === "running") {
			return { ok: false, summary: cloneSummary(entry.summary), outcome: "session_busy" };
		}
		const previousSummary = entry?.summary ?? input.launch.previousTaskSummary ?? null;
		const prongs = resolveTaskProngs(previousSummary);
		const target = prongs.find((prong) => prong.id === input.prongId);
		if (!target) {
			return { ok: false, summary: entry ? cloneSummary(entry.summary) : null, outcome: "unknown_prong" };
		}
		const active = resolveActiveProng(previousSummary, prongs);
		if (active?.id === target.id && entry) {
			// Already here. Rebuilding it would only replace a live session with a replay of itself.
			return { ok: true, summary: cloneSummary(entry.summary), outcome: "switched" };
		}
		const snapshot = target.sessionId.trim()
			? await this.sessionRuntime.readPersistedTaskSession(input.taskId, target.sessionId).catch(() => null)
			: null;
		if (!snapshot) {
			return { ok: false, summary: entry ? cloneSummary(entry.summary) : null, outcome: "no_history" };
		}
		try {
			const summary = await this.openTaskProng({
				taskId: input.taskId,
				launch: input.launch,
				prongs,
				activeProngId: target.id,
				keptMessages: snapshot.messages,
				prompt: "",
				clearTurnCheckpoints: true,
			});
			return { ok: true, summary, outcome: "switched" };
		} catch (error) {
			return {
				ok: false,
				summary: entry ? cloneSummary(entry.summary) : null,
				outcome: "failed",
				error: toErrorMessage(error),
			};
		}
	}

	async pruneTaskSession(input: {
		taskId: string;
		messageId: string;
		launch: TaskProngLaunchRequest;
	}): Promise<RuntimeTaskChatPruneResponse> {
		const entry = this.messageRepository.getTaskEntry(input.taskId);
		if (entry?.summary.state === "running") {
			return { ok: false, summary: cloneSummary(entry.summary), outcome: "session_busy" };
		}
		const cut = await this.resolveConversationCut(input.taskId, input.messageId);
		if (!cut.ok) {
			return { ok: false, summary: entry ? cloneSummary(entry.summary) : null, outcome: cut.reason };
		}
		const previousSummary = entry?.summary ?? input.launch.previousTaskSummary ?? null;
		const prongs = resolveTaskProngs(previousSummary);
		const active = resolveActiveProng(previousSummary, prongs);
		if (!active) {
			return { ok: false, summary: entry ? cloneSummary(entry.summary) : null, outcome: "no_history" };
		}
		// Forks that branched before the removed turn never contained it, so they stay; the ones
		// that branched at or after it (and their descendants) go with the turns they copied.
		const remainingProngs = prongsAfterPrune({
			prongs,
			activeProngId: active.id,
			userTurn: cut.userTurn,
		});
		try {
			const summary = await this.openTaskProng({
				taskId: input.taskId,
				launch: input.launch,
				prongs: remainingProngs,
				activeProngId: active.id,
				keptMessages: cut.keptMessages,
				prompt: "",
				clearTurnCheckpoints: true,
			});
			return { ok: true, summary, outcome: "pruned" };
		} catch (error) {
			return {
				ok: false,
				summary: entry ? cloneSummary(entry.summary) : null,
				outcome: "failed",
				error: toErrorMessage(error),
			};
		}
	}

	/**
	 * Turns a transcript row the user clicked into a position in the persisted conversation.
	 *
	 * The row id is only meaningful to the transcript it came from, so the position (and the turn's
	 * text, as a check) is what the cut is resolved from — see `cline-chat-fork.ts` for why the two
	 * are needed together.
	 */
	private async resolveConversationCut(
		taskId: string,
		messageId: string,
	): Promise<
		| { ok: true; keptMessages: ClineSdkPersistedMessage[]; userTurn: number }
		| { ok: false; reason: "no_history" | "stale_transcript" }
	> {
		const snapshot = await this.sessionRuntime.readPersistedTaskSession(taskId).catch(() => null);
		if (!snapshot) {
			return { ok: false, reason: "no_history" };
		}
		const transcript = await this.loadTaskSessionMessages(taskId).catch(() => []);
		const index = transcript.findIndex((message) => message.id === messageId);
		const target = index >= 0 ? transcript[index] : undefined;
		if (!target || target.role !== "user") {
			// The transcript moved on (a reload, another prong) or the row was never a user turn.
			return { ok: false, reason: "stale_transcript" };
		}
		let userTurn = 0;
		for (let position = 0; position <= index; position += 1) {
			if (transcript[position]?.role === "user") {
				userTurn += 1;
			}
		}
		const cut = resolveRewindCut(snapshot.messages, { userTurn, expectedText: target.content });
		if (!cut.ok) {
			return { ok: false, reason: cut.reason };
		}
		return { ok: true, keptMessages: cut.keptMessages, userTurn: cut.userTurn };
	}

	/**
	 * Replaces the task's conversation with one prong's history.
	 *
	 * Two prongs never run beside each other: they share one worktree, so the session this task is
	 * bound to is stopped before the next one starts. The runtime-level stop is deliberate — the
	 * service-level `stopTaskSession` writes `interrupted`, which the board answers by moving the
	 * card to Done.
	 */
	private async openTaskProng(input: {
		taskId: string;
		launch: TaskProngLaunchRequest;
		prongs: RuntimeTaskProng[];
		activeProngId: string;
		keptMessages: ClineSdkPersistedMessage[];
		prompt: string;
		clearTurnCheckpoints: boolean;
	}): Promise<RuntimeTaskSessionSummary> {
		await this.sessionRuntime.stopTaskSession(input.taskId).catch(() => null);
		return await this.startTaskSession({
			...input.launch,
			taskId: input.taskId,
			prompt: input.prompt,
			initialMessages: input.keptMessages,
			prongs: input.prongs,
			prongId: input.activeProngId,
			rebuildFromHistory: true,
			clearTurnCheckpoints: input.clearTurnCheckpoints,
		});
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
				warningMessage: joinSessionWarningMessages(entry.summary.warningMessage, warningMessage),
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
		this.clearInterruptedToolCallState(taskId);
		this.clearTaskQueuedTurn(taskId);
		this.planOnlyTurnTaskIds.delete(taskId);
		this.turnSettleTracker.abandon(taskId);
		this.providerIdByTaskId.delete(taskId);
		this.modelIdByTaskId.delete(taskId);
		this.providerErrorDetailByTaskId.delete(taskId);
		this.compactionByTaskId.delete(taskId);
		this.overflowRecoveredTaskIds.delete(taskId);
		this.guardStopTaskIds.delete(taskId);
		await this.sessionRuntime.clearTaskSessions(taskId).catch(() => undefined);
		this.messageRepository.clearHydratedTaskMessages(taskId);
		if (!existingEntry) {
			return null;
		}

		// `/clear` starts the task's conversation over, so the graph starts over with it: forks of a
		// conversation that no longer exists would only be reachable as empty prongs.
		const clearedProng = createInitialProng(now());
		const clearedEntry: ClineTaskSessionEntry = {
			summary: {
				...createDefaultSummary(taskId),
				mode: existingEntry.summary.mode,
				workspacePath: existingEntry.summary.workspacePath,
				// `/clear` resets the conversation, not the money the task has already spent, nor how
				// fast this task has been generating — the average is a task statistic, like the spend.
				...resolveCarriedSpendPatch(existingEntry.summary),
				outputRateAverage: existingEntry.summary.outputRateAverage ?? null,
				// The approved spend step describes the task, not the conversation, so a cleared task
				// keeps its allowance; the pending question belonged to the turn that was stopped.
				...(typeof existingEntry.summary.spendGuardStep === "number"
					? { spendGuardStep: existingEntry.summary.spendGuardStep }
					: {}),
				prongs: [clearedProng],
				activeProngId: clearedProng.id,
			},
			messages: [],
			activeAssistantMessageId: null,
			activeReasoningMessageId: null,
			toolMessageIdByToolCallId: new Map<string, string>(),
			toolInputByToolCallId: new Map<string, unknown>(),
			suppressedToolCallIds: new Set<string>(),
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
		// A rebuilt summary starts a new conversation, so an arm that pointed at the old turn is
		// dropped rather than left to fire at the end of some later one.
		this.clearTaskQueuedTurn(taskId);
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
			// Both token-rate readings describe this task's generation, so the rebind continues them
			// instead of blanking the composer's meter until the agent happens to run again.
			outputRate: existingEntry?.summary.outputRate ?? null,
			outputRateAverage: existingEntry?.summary.outputRateAverage ?? null,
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

	async loadTaskSessionMessages(
		taskId: string,
		onPersistedSpendUsd?: (persistedCostUsd: number | null) => void,
	): Promise<ClineTaskMessage[]> {
		return await this.messageRepository.hydrateTaskMessages(taskId, async () => {
			const snapshot = await this.sessionRuntime.readPersistedTaskSession(taskId);
			if (snapshot) {
				onPersistedSpendUsd?.(readPersistedSessionCostUsd(snapshot));
			}
			return snapshot;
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

	markAutoContinueDelivery(taskId: string, update: AutoContinueDeliveryUpdate): RuntimeTaskSessionSummary | null {
		const summary = this.messageRepository.markAutoContinueDelivery(taskId, update);
		if (!summary) {
			return null;
		}
		this.emitSummary(summary);
		return summary;
	}

	setAutoContinueDisabled(taskId: string, disabled: boolean): RuntimeTaskSessionSummary | null {
		const summary = this.messageRepository.setAutoContinueDisabled(taskId, disabled);
		if (!summary) {
			return null;
		}
		this.emitSummary(summary);
		return summary;
	}

	setTaskQueuedTurn(taskId: string, queuedTurn: QueuedTurnInput | null): RuntimeTaskSessionSummary | null {
		const entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry) {
			return null;
		}
		if (!queuedTurn) {
			clearQueuedTurn(taskId);
			const cleared = this.messageRepository.setQueuedTurnAt(taskId, null);
			if (cleared) {
				this.emitSummary(cleared);
			}
			return cleared;
		}
		// The birth time survives every refresh, so the marker only moves when the arm does.
		const armedAt = readQueuedTurn(taskId)?.armedAt ?? now();
		armQueuedTurn(taskId, normalizeQueuedTurn(queuedTurn, armedAt));
		const summary = this.messageRepository.setQueuedTurnAt(taskId, armedAt);
		if (summary) {
			this.emitSummary(summary);
		}
		return summary;
	}

	/** Drops the arm and its marker. Idempotent, and silent when there was nothing armed. */
	private clearTaskQueuedTurn(taskId: string): void {
		const wasArmed =
			readQueuedTurn(taskId) !== null || (this.messageRepository.getSummary(taskId)?.queuedTurnAt ?? null) !== null;
		clearQueuedTurn(taskId);
		if (!wasArmed) {
			return;
		}
		const summary = this.messageRepository.setQueuedTurnAt(taskId, null);
		if (summary) {
			this.emitSummary(summary);
		}
	}

	/**
	 * The pending arm and the turn it belongs to, resolved once the summary says the turn is over.
	 *
	 * Deferred out of the event that settled the turn (see `scheduleQueuedTurnDispatch`) and
	 * re-read afterwards, because both can move in between: a newer turn may have started, or the
	 * session may have been stopped. Either way the arm is consumed — a queued message fires once.
	 */
	private async dispatchQueuedTurn(taskId: string): Promise<void> {
		const entry = this.messageRepository.getTaskEntry(taskId);
		if (!entry) {
			clearQueuedTurn(taskId);
			return;
		}
		const turn = takeQueuedTurn(taskId);
		if (!turn) {
			return;
		}
		if (!isQueuedTurnBoundary(entry.summary.state) || isQueuedTurnEmpty(turn)) {
			// The turn moved on, or the composer was empty when the boundary arrived. Nothing is
			// sent and nothing reaches the transcript; the marker goes with the arm.
			this.clearTaskQueuedTurn(taskId);
			return;
		}
		// A user message, recorded as one: the queue delays a turn, it does not author one.
		const sent = await this.sendTaskSessionInput(
			taskId,
			turn.text,
			turn.mode ?? undefined,
			turn.images.length > 0 ? turn.images : undefined,
		);
		if (!sent) {
			this.clearTaskQueuedTurn(taskId);
			this.noteTaskSessionWarning(
				taskId,
				"The queued message could not be sent when this turn ended. It is still in the composer.",
			);
		}
	}

	/**
	 * Every summary change passes through `emitSummary`, so the queued turn's boundary is noticed
	 * here rather than in each of the settle paths (an agent `done`, a land, a provider failure).
	 */
	private scheduleQueuedTurnDispatch(summary: RuntimeTaskSessionSummary): void {
		if (!summary.queuedTurnAt) {
			return;
		}
		// A live turn is what the arm is waiting for, so there is nothing to decide yet.
		if (summary.state === "running") {
			return;
		}
		if (!isQueuedTurnBoundary(summary.state)) {
			// Settled, but not at a turn end: the agent aborted by itself or the session died. That
			// is a deliberate end too, so the arm is dropped rather than left to fire at the end of
			// some later turn the user never armed it for.
			this.clearTaskQueuedTurn(summary.taskId);
			return;
		}
		if (this.queuedTurnDispatchTaskIds.has(summary.taskId)) {
			return;
		}
		this.queuedTurnDispatchTaskIds.add(summary.taskId);
		setTimeout(() => {
			this.queuedTurnDispatchTaskIds.delete(summary.taskId);
			void this.dispatchQueuedTurn(summary.taskId);
		}, 0);
	}

	setLastLand(taskId: string, land: RuntimeTaskLastLand): RuntimeTaskSessionSummary | null {
		const summary = this.messageRepository.setLastLand(taskId, land);
		if (!summary) {
			return null;
		}
		this.emitSummary(summary);
		return summary;
	}

	/**
	 * A land the `task_land` tool completed is Kanban's own work, so the turn is settled from
	 * inside this process instead of waiting on the SDK to report the run's end.
	 *
	 * The SDK's `run-finished` / `done` / `ended` events are the same fact arriving second-hand,
	 * and a session whose event stream has gone quiet (a failed turn before it, a dropped hub
	 * subscription) would otherwise leave a landed card `running` with no checks even though the
	 * work is committed and pushed. The two settles share one builder, so whichever arrives first
	 * the card reads the same.
	 *
	 * A landing that still needs the agent (`conflicted`, `failed`) hands the turn back and only
	 * records the observation, exactly as the completing-tool contract requires.
	 */
	recordTaskLandOutcome(taskId: string, result: RuntimeTaskLandResponse): RuntimeTaskSessionSummary | null {
		const recorded = this.setLastLand(taskId, toLastLand(result));
		const entry = this.messageRepository.getTaskEntry(taskId);
		const completion = readTaskLandTurnCompletion(result);
		if (!entry || !completion) {
			return recorded;
		}
		const planOnlyTurn = this.planOnlyTurnTaskIds.has(taskId);
		const planTurn = planOnlyTurn || entry.summary.mode === "plan";
		const summary = updateSummary(entry, {
			...buildTaskLandCompletedTurnPatch({
				previousHookActivity: entry.summary.latestHookActivity,
				completion,
				planOnlyTurn,
				canReport: !planTurn,
			}),
			...(planTurn ? { state: "idle", reviewReason: null } : { state: "awaiting_review", reviewReason: "hook" }),
		});
		this.emitSummary(summary);
		return summary;
	}

	setLastAutoReview(taskId: string, review: RuntimeTaskReview): RuntimeTaskSessionSummary | null {
		const summary = this.messageRepository.setLastAutoReview(taskId, review);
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
		this.compactionByTaskId.clear();
		this.overflowRecoveredTaskIds.clear();
		this.taskStartInFlight.clear();
		this.guardStopTaskIds.clear();
		this.recordedAgentTimeByTaskId.clear();
		this.turnGuardSettingsCache = null;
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
		this.noteAgentTimeDelta(summary);
		this.messageRepository.emitSummary(summary);
		// The single funnel every summary change passes through, so the queued turn notices the end
		// of its turn here instead of in each settle path (an agent `done`, a land, a failure).
		this.scheduleQueuedTurnDispatch(summary);
	}

	/**
	 * Mirrors each settled turn's agent time into the task's durable time-tracking record.
	 *
	 * The summary total is what the board reads, but `sessions.json` is written from the browser's
	 * copy of the board state, so the summary total is not durable evidence. The record is. Only
	 * the increment is booked, and the first summary a runtime sees for a task seeds the baseline
	 * without booking, so a reload or a summary rebuild cannot book the same hours twice.
	 */
	private noteAgentTimeDelta(summary: RuntimeTaskSessionSummary): void {
		const total = Math.max(0, Math.trunc(summary.agentTimeMs ?? 0));
		const previous = this.recordedAgentTimeByTaskId.get(summary.taskId);
		if (previous === undefined) {
			this.recordedAgentTimeByTaskId.set(summary.taskId, total);
			return;
		}
		if (total <= previous) {
			return;
		}
		this.recordedAgentTimeByTaskId.set(summary.taskId, total);
		if (isHomeAgentSessionId(summary.taskId)) {
			return;
		}
		this.bookAgentTime(summary.taskId, summary.workspacePath, total - previous);
	}

	/**
	 * Books settled agent time against the task's *repository* record.
	 *
	 * The summary's own `workspacePath` is the task worktree, and the store keys one record per
	 * repository path: booking against the worktree minted a per-task file that `getTaskTime` never
	 * reads, so the hours were durable only on paper. The repository comes from the session start; a
	 * summary that outlived this runtime only carries the worktree, which resolves to its owner once.
	 */
	private bookAgentTime(taskId: string, workspacePath: string | null, deltaMs: number): void {
		const path = workspacePath?.trim() ?? "";
		const knownRepoPath = this.repoPathByTaskId.get(taskId);
		if (knownRepoPath) {
			this.recordAgentTime(knownRepoPath, taskId, deltaMs);
			return;
		}
		if (path.length === 0) {
			return;
		}
		if (!isTaskWorktreePath(path)) {
			this.repoPathByTaskId.set(taskId, path);
			this.recordAgentTime(path, taskId, deltaMs);
			return;
		}
		void resolveOwningRepositoryPath(path)
			.then((repoPath) => {
				if (!repoPath) {
					return;
				}
				this.repoPathByTaskId.set(taskId, repoPath);
				this.recordAgentTime(repoPath, taskId, deltaMs);
			})
			.catch(() => undefined);
	}

	private recordAgentTime(repoPath: string, taskId: string, deltaMs: number): void {
		void recordTaskAgentTime(repoPath, taskId, deltaMs).catch(() => {
			// Best effort: the summary keeps the total either way.
		});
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
			// The ledger's attribution: the adapter saw the request's numbers, this service knows
			// which project, task, provider and model they belong to.
			onRequestUsage: (sample) => {
				this.recordUsage?.({
					...sample,
					kind: "agent",
					workspacePath: entry.summary.workspacePath ?? null,
					taskId,
					providerId: this.resolveProviderIdForTask(taskId),
					modelId: this.modelIdByTaskId.get(taskId) ?? SDK_DEFAULT_MODEL_ID,
				});
			},
			onTurnSettled: () => {
				this.turnSettleTracker.settle(taskId);
				// The SDK has stopped aborting, so this is the first moment a dropped steer can be
				// handed back to it. A canceled turn clears its pending queue, and only the queue can
				// say whether the reply survived.
				void this.recoverDroppedSteerInputs(taskId);
			},
			// Read per tool call, not per chunk: the adapter asks once when a call starts, so a
			// Settings change reaches the next call without paying for a file read on the token path.
			repeatGuard: () => {
				const settings = this.readTurnGuardSettings();
				return { enabled: settings.repeatGuardEnabled, threshold: settings.repeatThreshold };
			},
			onRepeatDetected: (repeat) => {
				// A turn that is parked on a question for the user is not looping; only a live turn
				// can be stopped, and only once (the guard stop is latched).
				if (entry.summary.state !== "running") {
					return;
				}
				this.stopTurnForGuard(taskId, entry, {
					kind: "repeat",
					toolName: repeat.toolName,
					detail: repeat.detail,
					repeats: repeat.repeats,
					threshold: this.readTurnGuardSettings().repeatThreshold,
					at: now(),
				});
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
		// The spend trigger: a `usage` event is the only place the measured total moves, so this is
		// where a step can be crossed. Two number compares when nothing changed.
		this.maybeStopTurnForSpendGuard(taskId, entry, previousSummary);
		// The AI SDK reports the refusal both as an agent `error` and as `run-failed`. One notice,
		// one repair, regardless of how many reports arrive.
		const failedActivity = entry.summary.latestHookActivity;
		if (
			entry.summary.state !== "running" &&
			failedActivity?.hookEventName === "agent_error" &&
			isMissingToolResultsErrorMessage(failedActivity.finalMessage ?? failedActivity.activityText)
		) {
			// The terminal error replaced `warningMessage` with the raw AI SDK text; keep the warning
			// the summary had before it (a rebuilt worktree, say) next to the repair notice.
			this.startInterruptedToolCallRecovery(taskId, entry, previousSummary.warningMessage);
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
