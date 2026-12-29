// Translates raw SDK session events into Kanban summary and message mutations.
// Keep protocol-specific parsing here so the runtime and repository can stay
// focused on lifecycle, storage, and task-facing orchestration.
import { parseGitStatusMarker, parseTaskStatusMarker } from "../auto-continue/task-status-marker";
import type {
	RuntimeTaskChatToolProgress,
	RuntimeTaskSessionSummary,
	RuntimeTaskSessionUsage,
} from "../core/api-contract";
import {
	createToolCallSignature,
	detectRepeatedToolCall,
	isWaitToolCall,
	pushToolCallSignature,
	type RepeatedToolCall,
	repeatSignatureWindow,
} from "../turn-guard/turn-guard-repeat";
import type { UsageSample } from "../usage/usage-buckets";
import {
	type ContextOverflowMessageVariant,
	extractContextLimitTokens,
	formatContextOverflowMessageWithDetail,
	isContextOverflowMessage,
} from "./cline-context-overflow-compaction";
import {
	accumulateOutputRateAverage,
	beginGenerationIteration,
	type GenerationWindow,
	markGenerationDelta,
	resolveOutputRate,
} from "./cline-generation-rate";
import { extractProviderErrorDetail, preferProviderErrorDetail } from "./cline-provider-error";
import { describeProviderFailure } from "./cline-provider-failure-message";
import {
	appendAssistantChunk,
	appendReasoningChunk,
	type ClineTaskMessage,
	type ClineTaskSessionEntry,
	canReturnToRunning,
	clearActiveAssistantMessageContent,
	clearActiveTurnState,
	createAssistantMessage,
	createMessage,
	createReasoningMessage,
	finishToolCallMessage,
	isClineUserAttentionTool,
	isCreditLimitError,
	latestAssistantMessageMatches,
	now,
	setOrCreateAssistantMessage,
	setOrCreateReasoningMessage,
	startToolCallMessage,
	suppressToolCallMessage,
	takeSuppressedToolCall,
	updateSummary,
	updateToolCallProgress,
} from "./cline-session-state";
import { isSerializedToolCallText, shouldWriteAssistantText } from "./cline-text-noise";
import { formatClineToolCallLabel, getClineToolCallDisplay, parseToolInput } from "./cline-tool-call-display";
import { armTurnTimingPatch, settleTurnTimingPatch } from "./cline-turn-timing";
import type { ClineSdkAgentEvent, ClineSdkSessionEvent } from "./sdk-runtime-boundary";
import {
	buildTaskLandCompletedTurnPatch,
	readTaskLandCompletion,
	type TaskLandCompletion,
} from "./task-land-completion";
import { isTaskLandToolFailureNotice, readTaskLandInputRejection, TASK_LAND_TOOL_NAME } from "./task-land-tool-input";
import { readTimeTrackingReportCompletion } from "./time-tracking-completion";

const AUTO_COMPACTION_MESSAGE = "Compacting conversation to stay within the model's context limit…";

/**
 * The ceiling a provider named when it rejected the request for context size. `contextTokens` can
 * never describe that request (a rejected call reports no usage), so recording the stated limit is
 * what lets the meter and the composer say "over the model limit" instead of only "retry".
 */
function buildContextLimitHitPatch(detail: string | null | undefined): Partial<RuntimeTaskSessionSummary> {
	const limit = extractContextLimitTokens(detail);
	return limit === null ? {} : { contextLimitHit: { limit, at: now() } };
}

function toDisplayErrorMessage(errorMessage: string | null, variant: ContextOverflowMessageVariant): string {
	if (errorMessage && isContextOverflowMessage(errorMessage)) {
		return formatContextOverflowMessageWithDetail(errorMessage, variant);
	}
	return errorMessage ?? "Unknown agent error";
}

function normalizePreviewText(value: string | null | undefined): string | null {
	if (typeof value !== "string") {
		return null;
	}
	const normalized = value.replace(/\s+/g, " ").trim();
	return normalized || null;
}

function readTokenCount(value: unknown): number | null {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : null;
}

function formatTokenCount(tokens: number): string {
	return tokens >= 1000 ? `${Math.round(tokens / 100) / 10}k` : String(tokens);
}

// The SDK emits `status-notice` for compaction with `{ kind, reason, triggerTokens, contextWindowTokens }`
// metadata. Prefer those real numbers over a generic notice so the user sees why compaction fired.
function buildAutoCompactionMessage(metadata: Record<string, unknown> | null): string {
	const triggerTokens = readTokenCount(metadata?.triggerTokens);
	const contextWindowTokens = readTokenCount(metadata?.contextWindowTokens);
	if (triggerTokens === null || contextWindowTokens === null) {
		return AUTO_COMPACTION_MESSAGE;
	}
	return `Compacting conversation to stay within the model's context limit (${formatTokenCount(triggerTokens)} of ${formatTokenCount(contextWindowTokens)} tokens)…`;
}

/**
 * State for a turn that stopped because it was aborted.
 *
 * Kanban issues every abort a native Cline turn ever sees (Pause, a mid-turn reply, a credit-limit
 * stop), so an aborted terminal event means "the turn stopped", and never "the session died":
 * `interrupted` is what the board reads as "the session is gone" and answers by moving the card to
 * Done, so only Kanban's own stop/abort may write it. A turn that already settled keeps its state,
 * because a reviewed summary carries the error or credit-limit warning the abort must not wipe.
 */
function resolveAbortedTurnPatch(entry: ClineTaskSessionEntry): Partial<RuntimeTaskSessionSummary> {
	// Only a turn that still looks live needs settling; an idle session has nothing to change and a
	// reviewed or failed one carries a warning the abort must not wipe.
	return entry.summary.state === "running" ? { state: "idle", reviewReason: null } : {};
}

function toPreviewText(value: string | null | undefined, maxLength = 160): string | null {
	const normalized = normalizePreviewText(value);
	if (!normalized) {
		return null;
	}
	return normalized.length > maxLength ? `${normalized.slice(0, maxLength - 1).trimEnd()}…` : normalized;
}

export interface ApplyClineSessionEventInput {
	event: unknown;
	taskId: string;
	entry: ClineTaskSessionEntry;
	pendingTurnCancelTaskIds: Set<string>;
	/**
	 * Tasks whose current turn was started with "plan first, do not modify files". A plan turn
	 * cannot commit or push anything, so its `GIT_STATUS:` line is not a report.
	 */
	planOnlyTurnTaskIds: Set<string>;
	isClineProvider: boolean;
	/**
	 * Verbose provider text the SDK logger reported for this task. The SDK emits
	 * `error` events with the provider's top-level message only, so this is what
	 * turns "Provider returned error" into something actionable.
	 */
	providerErrorDetail?: string | null;
	/**
	 * Provider and model for this task, so a wrapper-only failure can name what failed
	 * instead of echoing "Provider returned error".
	 */
	providerId?: string | null;
	modelId?: string | null;
	/**
	 * Called once per completed model request with that request's own token/cost deltas and its
	 * measured generation window — the only point where provider, model and a single request's
	 * numbers describe the same thing. Feeds the machine-wide usage ledger; it does no I/O here.
	 */
	onRequestUsage?: (sample: ClineRequestUsageSample) => void;
	/**
	 * Invoked once the SDK has finished the turn and cleared its own `aborting` flag, which
	 * only the session-level `ended` event reports. The agent `done` / `run-finished` /
	 * `run-failed` / terminal `error` events all arrive *before* that (they come from the run
	 * loop, `ended` from `completeInteractiveTurn`), so settling on them would let a follow-up
	 * send race into a session that is still aborting — where the SDK silently drops it.
	 */
	onTurnSettled?: () => void;
	/**
	 * The repeat trigger's current settings. Read once per tool call (never per streamed chunk), so a
	 * change in Settings reaches the next call without restarting the session.
	 */
	repeatGuard?: () => { enabled: boolean; threshold: number };
	/** A tool call repeated often enough to look like the agent is going in circles. */
	onRepeatDetected?: (repeat: RepeatedToolCall) => void;
	emitSummary: (summary: RuntimeTaskSessionSummary) => void;
	emitMessage: (taskId: string, message: ClineTaskMessage) => void;
}

/**
 * One completed request's own numbers, before the session service attributes it to a project.
 *
 * Provider/model and workspace/task are filled in by the service (it holds the resolved values), so
 * the adapter can never mislabel a request it only saw an event for.
 */
export type ClineRequestUsageSample = Omit<UsageSample, "kind" | "workspacePath" | "taskId" | "providerId" | "modelId">;

type ClineSdkChunkEvent = Extract<ClineSdkSessionEvent, { type: "chunk" }>;
type ClineSdkHookEvent = Extract<ClineSdkSessionEvent, { type: "hook" }>;
type ClineSdkEndedEvent = Extract<ClineSdkSessionEvent, { type: "ended" }>;
type ClineSdkStatusEvent = Extract<ClineSdkSessionEvent, { type: "status" }>;
type RawClineSdkAgentEvent = ClineSdkAgentEvent | (Record<string, unknown> & { type: string });

function asRecord(value: unknown): Record<string, unknown> | null {
	return value && typeof value === "object" ? (value as Record<string, unknown>) : null;
}

function readAgentEvent(event: unknown): RawClineSdkAgentEvent | null {
	const record = asRecord(event);
	if (!record || record.type !== "agent_event") {
		return null;
	}
	const payload = asRecord(record.payload);
	if (!payload) {
		return null;
	}
	const agentEvent = asRecord(payload.event);
	if (!agentEvent || typeof agentEvent.type !== "string") {
		return null;
	}
	return agentEvent as unknown as RawClineSdkAgentEvent;
}

function readChunkEvent(event: unknown): ClineSdkChunkEvent | null {
	const record = asRecord(event);
	if (!record || record.type !== "chunk") {
		return null;
	}
	const payload = asRecord(record.payload);
	if (!payload || typeof payload.sessionId !== "string" || typeof payload.chunk !== "string") {
		return null;
	}
	if (payload.stream !== "stdout" && payload.stream !== "stderr" && payload.stream !== "agent") {
		return null;
	}
	return { type: "chunk", payload: payload as unknown as ClineSdkChunkEvent["payload"] };
}

function readHookEvent(event: unknown): ClineSdkHookEvent | null {
	const record = asRecord(event);
	if (!record || record.type !== "hook") {
		return null;
	}
	const payload = asRecord(record.payload);
	if (!payload || typeof payload.sessionId !== "string") {
		return null;
	}
	return { type: "hook", payload: payload as unknown as ClineSdkHookEvent["payload"] };
}

function readEndedEvent(event: unknown): ClineSdkEndedEvent | null {
	const record = asRecord(event);
	if (!record || record.type !== "ended") {
		return null;
	}
	const payload = asRecord(record.payload);
	if (!payload || typeof payload.sessionId !== "string" || typeof payload.reason !== "string") {
		return null;
	}
	return { type: "ended", payload: payload as unknown as ClineSdkEndedEvent["payload"] };
}

function readStatusEvent(event: unknown): ClineSdkStatusEvent | null {
	const record = asRecord(event);
	if (!record || record.type !== "status") {
		return null;
	}
	const payload = asRecord(record.payload);
	if (!payload || typeof payload.sessionId !== "string" || typeof payload.status !== "string") {
		return null;
	}
	return { type: "status", payload: payload as ClineSdkStatusEvent["payload"] };
}

function getRetainedClineToolActivity(entry: ClineTaskSessionEntry): {
	toolName: string | null;
	toolInputSummary: string | null;
} {
	const latestHookActivity = entry.summary.latestHookActivity;
	if (!latestHookActivity || latestHookActivity.source !== "cline-sdk" || !latestHookActivity.toolName) {
		return {
			toolName: null,
			toolInputSummary: null,
		};
	}

	return {
		toolName: latestHookActivity.toolName,
		toolInputSummary: latestHookActivity.toolInputSummary ?? null,
	};
}

function extractAgentErrorMessage(error: unknown): string | null {
	// Structured provider payloads (JSON bodies, AI SDK errors) carry the real
	// message deeper than `error.message`; the shared extractor finds it.
	return extractProviderErrorDetail(error);
}

function readNonNegativeNumber(record: Record<string, unknown> | null, key: string): number | null {
	const value = record?.[key];
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
		return null;
	}
	return value;
}

/** Adds a token delta to the running total; the run total only ever moves it forwards. */
function addTokenTotal(previous: number | undefined, delta: number | null, runTotal: number | null): number {
	const base = previous ?? 0;
	if (delta !== null) {
		return base + Math.floor(delta);
	}
	return runTotal === null ? base : Math.max(base, Math.floor(runTotal));
}

function addCostTotal(
	previous: number | null | undefined,
	delta: number | null,
	runTotal: number | null,
): number | null {
	if (delta !== null) {
		return (previous ?? 0) + delta;
	}
	if (runTotal !== null) {
		return Math.max(previous ?? 0, runTotal);
	}
	return previous ?? null;
}

/**
 * The SDK's `usage` agent event is scoped to one agent *run*: the core builds a fresh agent runtime
 * for every turn, so `totalCost` / `totalInputTokens` are that run's totals and restart at zero on
 * the next turn. Only `cost` / `inputTokens` and friends are per-call deltas. The session's real
 * total lives in the SDK's own accumulator (`usageBySession`, persisted as `metadata.totalCost`) and
 * is never emitted as an event, so Kanban rebuilds it by summing the deltas onto what the summary
 * already carries.
 *
 * Two rules keep the readout from ever going backwards: a missing delta keeps the figure we already
 * have (a provider that stops reporting a cost must not blank the pill), and a run total is only
 * used as a fallback, clamped to the total we have already accumulated.
 */
function accumulateUsage(
	previousUsage: RuntimeTaskSessionUsage | null | undefined,
	record: Record<string, unknown> | null,
): RuntimeTaskSessionUsage | null {
	const deltaInput = readNonNegativeNumber(record, "inputTokens");
	const deltaOutput = readNonNegativeNumber(record, "outputTokens");
	const deltaCacheRead = readNonNegativeNumber(record, "cacheReadTokens");
	const deltaCacheWrite = readNonNegativeNumber(record, "cacheWriteTokens");
	const deltaCost = readNonNegativeNumber(record, "cost");
	const runInput = readNonNegativeNumber(record, "totalInputTokens");
	const runOutput = readNonNegativeNumber(record, "totalOutputTokens");
	const runCost = readNonNegativeNumber(record, "totalCost");
	const hasUsageField = [
		deltaInput,
		deltaOutput,
		deltaCacheRead,
		deltaCacheWrite,
		deltaCost,
		runInput,
		runOutput,
		runCost,
	].some((value) => value !== null);
	if (!hasUsageField) {
		return previousUsage ?? null;
	}
	return {
		inputTokens: addTokenTotal(previousUsage?.inputTokens, deltaInput, runInput),
		outputTokens: addTokenTotal(previousUsage?.outputTokens, deltaOutput, runOutput),
		cacheReadTokens: addTokenTotal(previousUsage?.cacheReadTokens, deltaCacheRead, null),
		cacheWriteTokens: addTokenTotal(previousUsage?.cacheWriteTokens, deltaCacheWrite, null),
		totalCostUsd: addCostTotal(previousUsage?.totalCostUsd, deltaCost, runCost),
	};
}

/**
 * `contextTokens` stays the per-call prompt size — that is the context size the meter wants — while
 * `usage` accumulates into the task's running session totals.
 *
 * `outputRate` describes this one request: its own `outputTokens` delta over its own window.
 * `outputRateAverage` is the separate task-level running total that request contributes to, so the
 * readout can show both "how fast is it right now" and "how fast has this task been". A sample too
 * small to trust reaches neither — the previous figures stand instead of blanking or diluting.
 */
function buildUsageSummaryPatch(
	agentEvent: RawClineSdkAgentEvent,
	previousUsage: RuntimeTaskSessionUsage | null | undefined,
	previousAverage: RuntimeTaskSessionSummary["outputRateAverage"],
	previousLastCompaction: RuntimeTaskSessionSummary["lastCompaction"],
	generationWindow: GenerationWindow | undefined,
): { patch: Partial<RuntimeTaskSessionSummary>; request: ClineRequestUsageSample | null } {
	const record = asRecord(agentEvent);
	const at = now();
	const contextTokens = readNonNegativeNumber(record, "inputTokens");
	const patch: Partial<RuntimeTaskSessionSummary> =
		contextTokens === null ? {} : { contextTokens: Math.floor(contextTokens), contextTokensAt: at };
	const usage = accumulateUsage(previousUsage, record);
	const outputRate = resolveOutputRate({
		window: generationWindow,
		outputTokens: readNonNegativeNumber(record, "outputTokens"),
		at,
	});
	const measurementPatch = outputRate
		? { outputRate, outputRateAverage: accumulateOutputRateAverage(previousAverage, outputRate) }
		: {};
	const compactionPatch = resolvePostCompactionMeasurement(previousLastCompaction, contextTokens, at);
	return {
		patch: {
			...patch,
			...compactionPatch,
			...(!usage ? {} : { usage }),
			...measurementPatch,
		},
		// A usage event with no number at all describes nothing; the ledger must not book a request
		// it cannot measure. The per-request deltas (not the run totals) are what it records.
		request:
			contextTokens === null && usage === null
				? null
				: {
						at,
						inputTokens: contextTokens ?? 0,
						outputTokens: readNonNegativeNumber(record, "outputTokens") ?? 0,
						cacheReadTokens: readNonNegativeNumber(record, "cacheReadTokens") ?? 0,
						cacheWriteTokens: readNonNegativeNumber(record, "cacheWriteTokens") ?? 0,
						costDeltaUsd: readNonNegativeNumber(record, "cost"),
						runCostTotalUsd: readNonNegativeNumber(record, "totalCost"),
						rateWindowMs: outputRate?.windowMs ?? null,
						rateOutputTokens: outputRate?.outputTokens ?? null,
					},
	};
}

/**
 * Closes the loop on the last compaction with the provider's own after-figure.
 *
 * A compaction records the prompt it replaced; the size *after* it is unknowable until the next
 * request completes, and estimating it would defeat the point of keeping the measurement. So the
 * first usage event after a compaction fills `measuredAfter` and adds the saving to the task total,
 * once — `measuredAfter !== null` is the guard, so later requests cannot keep re-counting it.
 */
function resolvePostCompactionMeasurement(
	previous: RuntimeTaskSessionSummary["lastCompaction"],
	contextTokens: number | null,
	at: number,
): Partial<RuntimeTaskSessionSummary> {
	if (!previous || previous.measuredAfter != null || contextTokens === null) {
		return {};
	}
	const measuredAfter = Math.floor(contextTokens);
	const saved = Math.max(0, (previous.measuredBefore ?? 0) - measuredAfter);
	return {
		lastCompaction: {
			...previous,
			measuredAfter,
			savedTokensTotal: (previous.savedTokensTotal ?? 0) + saved,
			at,
		},
	};
}

/**
 * Stamps one streamed chunk so the request's own span can be measured. Cheap by design: the adapter
 * already reads `now()` several times per chunk, and this adds no summary patch — the rate is only
 * published on the `usage` event, i.e. once per model request.
 */
function stampGenerationDelta(entry: ClineTaskSessionEntry): void {
	entry.generationWindow = markGenerationDelta(entry.generationWindow, now());
}

/**
 * A turn that was only allowed to plan cannot have committed or pushed anything, so whatever its
 * `GIT_STATUS:` line says is not a report: agents answer the protocol by copying its example
 * instead of stating that nothing was committed. Plan-mode sessions have no write tools at all.
 */
interface TurnReportability {
	/**
	 * The plan-only launch turn, expected to produce a plan and stop. `buildTurnFinishedSummaryPatch`
	 * publishes it so auto-continue can suppress exactly that turn — the card's `startInPlanMode`
	 * flag is a launch preference and would suppress every later turn of the same card too.
	 */
	planOnlyTurn: boolean;
	/** Whether a `GIT_STATUS:` / `KANBAN_STATUS:` report from this turn means anything. */
	canReport: boolean;
}

function resolveTurnReportability(entry: ClineTaskSessionEntry, input: ApplyClineSessionEventInput): TurnReportability {
	const planOnlyTurn = input.planOnlyTurnTaskIds.has(entry.summary.taskId);
	// A plan-mode session or a plan-only launch turn has no write tools, so it can neither commit
	// nor claim to have done so. Reporting `uncommitted` there would be true and useless.
	return { planOnlyTurn, canReport: !planOnlyTurn && entry.summary.mode !== "plan" };
}

/**
 * A plan turn produced a plan, not work to review.
 *
 * The plan-only launch turn (`startInPlanMode`) and a plan-mode session both stop so a human can
 * read and approve a plan; moving the card to Review for that read as "the work is ready", fired a
 * ready-for-review notification and invited a review of nothing. A plan turn therefore settles as
 * `idle`, and the card stays where it is.
 */
function isPlanTurn(entry: ClineTaskSessionEntry, input: { planOnlyTurnTaskIds: Set<string> }): boolean {
	return input.planOnlyTurnTaskIds.has(entry.summary.taskId) || entry.summary.mode === "plan";
}

/**
 * Patch that closes a turn. Both turn-end events (`run-finished`, `done`) build the same summary,
 * including the `GIT_STATUS:` / `KANBAN_STATUS:` markers the agent reported, so every surface can
 * say whether the work is committed / pushed and whether anything is left without re-parsing the
 * transcript on every render. A turn that reports no marker clears the previous claim instead of
 * leaving a stale one behind.
 */
function buildTurnFinishedSummaryPatch(
	entry: ClineTaskSessionEntry,
	finalText: string,
	reportability: TurnReportability,
): Partial<RuntimeTaskSessionSummary> {
	const previousHookActivity = entry.summary.latestHookActivity;
	const reported = Boolean(finalText) && reportability.canReport;
	return {
		lastOutputAt: now(),
		lastHookAt: now(),
		planOnlyTurn: reportability.planOnlyTurn,
		reportedGitStatus: reported ? parseGitStatusMarker(finalText) : null,
		reportedKanbanStatus: reported ? parseTaskStatusMarker(finalText) : null,
		latestHookActivity: {
			activityText: finalText ? `Final: ${finalText}` : (previousHookActivity?.activityText ?? null),
			toolName: previousHookActivity?.toolName ?? null,
			toolInputSummary: previousHookActivity?.toolInputSummary ?? null,
			finalMessage: finalText || (previousHookActivity?.finalMessage ?? null),
			hookEventName: "agent_end",
			notificationType: previousHookActivity?.notificationType ?? null,
			source: "cline-sdk",
		},
	};
}

/**
 * Settles the turn a successful land ended, without writing the tool's payload as prose.
 *
 * The land itself already settled the summary from inside Kanban (`recordTaskLandOutcome`), so a
 * session whose event stream went quiet could not leave the card `running`. This is the same fact
 * arriving second-hand from the SDK, and it re-applies the same patch — a second settle is a
 * no-op, and the extra frame cannot disagree because both come from one builder.
 */
function settleTaskLandCompletion(input: ApplyClineSessionEventInput, completion: TaskLandCompletion): void {
	const entry = input.entry;
	const reportability = resolveTurnReportability(entry, input);
	const patch = buildTaskLandCompletedTurnPatch({
		previousHookActivity: entry.summary.latestHookActivity,
		completion,
		planOnlyTurn: reportability.planOnlyTurn,
		canReport: reportability.canReport,
	});
	clearActiveTurnState(entry);
	emitSummary(input, {
		...patch,
		// A landing ends the turn, so the agent's working time is booked here too.
		...settleTurnTimingPatch(entry.summary),
		...(isPlanTurn(entry, input)
			? { state: "idle", reviewReason: null }
			: { state: "awaiting_review", reviewReason: "hook" }),
	});
}

function emitAssistantTextSummary(input: ApplyClineSessionEventInput, text: string | null): void {
	const fullPreviewText = normalizePreviewText(text);
	const previewText = toPreviewText(fullPreviewText);
	const retainedToolActivity = getRetainedClineToolActivity(input.entry);
	emitSummary(input, {
		state: "running",
		lastOutputAt: now(),
		lastHookAt: now(),
		latestHookActivity: {
			activityText: previewText ?? "Agent active",
			toolName: retainedToolActivity.toolName,
			toolInputSummary: retainedToolActivity.toolInputSummary,
			finalMessage: fullPreviewText,
			hookEventName: "assistant_delta",
			notificationType: null,
			source: "cline-sdk",
		},
	});
}

/**
 * Drops a reply whose whole text turned out to be a serialization (a tool call a provider surfaced
 * as prose) and empties the streamed bubble, because the fragment shown up to that point is no more
 * meaningful than the whole. The turn keeps running: this is the loop's own machinery.
 */
function discardSerializedAssistantText(input: ApplyClineSessionEventInput): void {
	const cleared = clearActiveAssistantMessageContent(input.entry);
	input.entry.activeAssistantMessageId = null;
	if (cleared) {
		input.emitMessage(input.taskId, cleared);
	}
	emitSummary(input, { lastOutputAt: now(), lastHookAt: now() });
}

function readMessagePartText(message: unknown, partType: "text" | "reasoning"): string | null {
	const messageRecord = asRecord(message);
	const content = messageRecord?.content;
	if (!Array.isArray(content)) {
		return null;
	}
	const text = content
		.map((part) => {
			const partRecord = asRecord(part);
			if (!partRecord || partRecord.type !== partType || typeof partRecord.text !== "string") {
				return "";
			}
			return partRecord.text;
		})
		.join("");
	return text.length > 0 ? text : null;
}

export function extractClineSessionId(event: unknown): string | null {
	const record = asRecord(event);
	if (!record) {
		return null;
	}
	const payload = asRecord(record.payload);
	return payload && typeof payload.sessionId === "string" ? payload.sessionId : null;
}

/**
 * Feeds one started tool call to the repeat trigger of the turn guard.
 *
 * The signal is the call, not the prose: a stuck model re-issues the same tool with the same input
 * (or alternates between two of them), while a healthy long task keeps changing what it calls. Two
 * rules live in `turn-guard-repeat.ts` and are honoured here:
 *
 *   * the comparison is the **whole call** (a hash of the full input), never the truncated display
 *     summary the card shows — that text is passed along as the label only, so five different edits
 *     of one file are five different calls;
 *   * a call that is only **waiting** (`run_commands` with a `sleep`) never enters the window at
 *     all — polling a background process is not a loop.
 *
 * The window is cleared once it fires, so a stop that is already under way cannot report the same
 * loop again on the next call.
 */
function trackToolCallForRepeatGuard(
	input: ApplyClineSessionEventInput,
	call: {
		toolName: string | null;
		toolInput: unknown;
		display: { toolName: string | null; inputSummary: string | null };
	},
): void {
	const settings = input.repeatGuard?.();
	if (!settings?.enabled) {
		return;
	}
	const parsedInput = parseToolInput(call.toolInput);
	if (isWaitToolCall(call.toolName, parsedInput)) {
		return;
	}
	const signature = createToolCallSignature({
		toolName: call.toolName,
		toolInput: parsedInput,
		displayToolName: call.display.toolName,
		detail: call.display.inputSummary,
	});
	if (!signature) {
		return;
	}
	input.entry.recentToolSignatures = pushToolCallSignature(
		input.entry.recentToolSignatures ?? [],
		signature,
		repeatSignatureWindow(settings.threshold),
	);
	const repeated = detectRepeatedToolCall(input.entry.recentToolSignatures, settings.threshold);
	if (!repeated) {
		return;
	}
	input.entry.recentToolSignatures = [];
	input.onRepeatDetected?.(repeated);
}

// Translate raw SDK events into Kanban summary and chat mutations so the session service can stay focused on host ownership.
export function applyClineSessionEvent(input: ApplyClineSessionEventInput): void {
	const { entry, event, taskId } = input;
	const agentEvent = readAgentEvent(event);
	const chunkEvent = readChunkEvent(event);
	const hookEvent = readHookEvent(event);
	const endedEvent = readEndedEvent(event);
	const statusEvent = readStatusEvent(event);

	if (agentEvent?.type === "iteration_start") {
		// Opens the bracket the fallback measurement uses when a provider streams nothing. Dropped
		// afterwards: a window must never span two requests.
		entry.generationWindow = beginGenerationIteration(now());
		// The turn's first request to the provider arms the agent-time clock; later iterations of
		// the same turn leave it running (see `armTurnTimingPatch`).
		const timing = armTurnTimingPatch(entry.summary);
		if (Object.keys(timing).length > 0) {
			emitSummary(input, timing);
		}
		return;
	}

	if (agentEvent?.type === "usage") {
		const usagePatch = buildUsageSummaryPatch(
			agentEvent,
			entry.summary.usage,
			entry.summary.outputRateAverage,
			entry.summary.lastCompaction,
			entry.generationWindow,
		);
		// This request is finished, so its stream span is spent. The next one opens its own bracket
		// on `iteration_start` or on its first chunk, whichever arrives.
		entry.generationWindow = undefined;
		if (usagePatch.request) {
			input.onRequestUsage?.(usagePatch.request);
		}
		if (Object.keys(usagePatch.patch).length > 0) {
			emitSummary(input, usagePatch.patch);
		}
		return;
	}

	if (agentEvent?.type === "error") {
		const errorMessage = "error" in agentEvent ? extractAgentErrorMessage(agentEvent.error) : null;
		const eventRecord = asRecord(agentEvent);
		const rawMessage = typeof eventRecord?.message === "string" ? eventRecord.message.trim() || null : null;
		// The SDK reports the provider's top-level phrase here; prefer the body it
		// reported to the logger so the summary explains the failure.
		const detailedErrorMessage = preferProviderErrorDetail(errorMessage, input.providerErrorDetail);
		const creditLimitSource = detailedErrorMessage ?? rawMessage;
		const sdkRecoverable = typeof agentEvent.recoverable === "boolean" ? agentEvent.recoverable : false;
		const creditLimitError = input.isClineProvider && isCreditLimitError(creditLimitSource);
		const recoverable = sdkRecoverable && !creditLimitError;
		const displayMessage = toDisplayErrorMessage(
			describeProviderFailure(detailedErrorMessage, {
				providerId: input.providerId,
				modelId: input.modelId,
			}),
			recoverable ? "retrying" : "terminal",
		);
		const retainedToolActivity = getRetainedClineToolActivity(entry);
		if (!recoverable) {
			// No settle here: a terminal error is still followed by the session `ended` event,
			// and that is the only report that the SDK has stopped aborting the turn.
			clearActiveTurnState(entry);
		}
		// A failed `task_land` call is the tool's own business: a rejected input is corrected by the
		// model, and a failed landing is rendered by its widget. The SDK's mistake tracker reports
		// both as a recoverable error, which would otherwise put a redundant "Retrying: …" line —
		// JSON payload and all — into the transcript.
		const toolFailureNotice = isTaskLandToolFailureNotice(detailedErrorMessage ?? rawMessage);
		if (recoverable && detailedErrorMessage && !toolFailureNotice) {
			const retryMsg = createMessage(taskId, "system", `Retrying: ${displayMessage}`);
			entry.messages.push(retryMsg);
			input.emitMessage(taskId, retryMsg);
		}
		emitSummary(input, {
			...(recoverable
				? {}
				: {
						state: "awaiting_review",
						reviewReason: "error",
						warningMessage: creditLimitError ? null : displayMessage,
						...buildContextLimitHitPatch(detailedErrorMessage),
						// A terminal error ends the turn, so its working time is booked here.
						...settleTurnTimingPatch(entry.summary),
					}),
			lastOutputAt: now(),
			lastHookAt: now(),
			latestHookActivity: {
				// The card renders this line too, so a tool-failure notice must not carry the
				// tracker's payload text either.
				activityText: recoverable
					? toolFailureNotice
						? "Retrying a tool call…"
						: `Retrying after error: ${displayMessage}`
					: `Agent error: ${displayMessage}`,
				toolName: retainedToolActivity.toolName,
				toolInputSummary: retainedToolActivity.toolInputSummary,
				finalMessage: recoverable ? null : displayMessage,
				hookEventName: "agent_error",
				notificationType: creditLimitError ? "credit_limit" : null,
				source: "cline-sdk",
			},
		});
		return;
	}

	if (agentEvent?.type === "run-failed") {
		// The session `ended` event still follows this one, and only that report clears the SDK's
		// aborting flag, so the turn is not settled here.
		// A failure of a turn that is already running belongs to the newer turn, so it is reported
		// even while a cancel marker from an earlier turn is still around.
		if (input.pendingTurnCancelTaskIds.has(taskId) && entry.summary.state !== "running") {
			emitTurnCanceled(input);
			return;
		}
		const errorMessage = "error" in agentEvent ? extractAgentErrorMessage(agentEvent.error) : null;
		const detailedErrorMessage = preferProviderErrorDetail(errorMessage, input.providerErrorDetail);
		const displayMessage = toDisplayErrorMessage(
			describeProviderFailure(detailedErrorMessage, {
				providerId: input.providerId,
				modelId: input.modelId,
			}),
			"terminal",
		);
		const retainedToolActivity = getRetainedClineToolActivity(entry);
		clearActiveTurnState(entry);
		emitSummary(input, {
			state: "awaiting_review",
			reviewReason: "error",
			warningMessage: displayMessage,
			...buildContextLimitHitPatch(detailedErrorMessage),
			lastOutputAt: now(),
			lastHookAt: now(),
			latestHookActivity: {
				activityText: `Agent error: ${displayMessage}`,
				toolName: retainedToolActivity.toolName,
				toolInputSummary: retainedToolActivity.toolInputSummary,
				finalMessage: displayMessage,
				hookEventName: "agent_error",
				notificationType: input.isClineProvider && isCreditLimitError(detailedErrorMessage) ? "credit_limit" : null,
				source: "cline-sdk",
			},
		});
		return;
	}

	if (agentEvent?.type === "assistant-text-delta") {
		stampGenerationDelta(entry);
		const accumulated = typeof agentEvent.accumulatedText === "string" ? agentEvent.accumulatedText : null;
		const text = typeof agentEvent.text === "string" ? agentEvent.text : null;
		if (typeof accumulated === "string") {
			// The last delta of a tool call a provider rendered as text: the accumulated value is
			// then the whole call, which is not something the agent said.
			if (!shouldWriteAssistantText(accumulated)) {
				discardSerializedAssistantText(input);
				return;
			}
			const message =
				setOrCreateAssistantMessage(entry, taskId, accumulated) ??
				createAssistantMessage(entry, taskId, accumulated);
			input.emitMessage(taskId, message);
		} else if (typeof text === "string" && text.length > 0) {
			input.emitMessage(taskId, appendAssistantChunk(entry, taskId, text));
		}
		emitAssistantTextSummary(input, accumulated ?? text);
		return;
	}

	if (agentEvent?.type === "content_start" && agentEvent.contentType === "text") {
		stampGenerationDelta(entry);
		const accumulated = typeof agentEvent.accumulated === "string" ? agentEvent.accumulated : null;
		const text = typeof agentEvent.text === "string" ? agentEvent.text : null;
		if (typeof accumulated === "string") {
			if (!shouldWriteAssistantText(accumulated)) {
				discardSerializedAssistantText(input);
				return;
			}
			const message =
				setOrCreateAssistantMessage(entry, taskId, accumulated) ??
				createAssistantMessage(entry, taskId, accumulated);
			input.emitMessage(taskId, message);
		} else if (typeof text === "string" && text.length > 0) {
			input.emitMessage(taskId, appendAssistantChunk(entry, taskId, text));
		}
		emitAssistantTextSummary(input, accumulated ?? text);
		return;
	}

	if (agentEvent?.type === "notice") {
		const message = typeof agentEvent.message === "string" ? agentEvent.message.trim() : "";
		const noticeReason: string | null = typeof agentEvent.reason === "string" ? agentEvent.reason : null;
		const noticeType = typeof agentEvent.noticeType === "string" ? agentEvent.noticeType : null;
		if (
			input.isClineProvider &&
			isCreditLimitError(message) &&
			(noticeType === "recovery" || noticeReason === "recovery")
		) {
			return;
		}
		// `reason` is the only discriminator: the SDK always reports `noticeType: "status"` here.
		if (noticeReason === "auto_compaction") {
			const noticeMetadata = asRecord(asRecord(agentEvent)?.metadata);
			const compactionMessage = buildAutoCompactionMessage(noticeMetadata);
			const compactMessage = createMessage(taskId, "status", compactionMessage);
			compactMessage.meta = {
				hookEventName: "auto_compaction",
				messageKind: "auto_compaction",
				displayRole: "status",
				reason: "auto_compaction",
			};
			entry.messages.push(compactMessage);
			input.emitMessage(taskId, compactMessage);
			const contextWindowTokens = readTokenCount(noticeMetadata?.contextWindowTokens);
			emitSummary(input, {
				lastOutputAt: now(),
				lastHookAt: now(),
				...(contextWindowTokens !== null ? { contextWindowTokens } : {}),
				latestHookActivity: {
					activityText: compactionMessage,
					toolName: null,
					toolInputSummary: null,
					finalMessage: null,
					hookEventName: "auto_compaction",
					notificationType: null,
					source: "cline-sdk",
				},
			});
			return;
		}
		if (message) {
			const displayRole = typeof agentEvent.displayRole === "string" ? agentEvent.displayRole : "system";
			const reason = typeof agentEvent.reason === "string" ? agentEvent.reason : null;
			const normalizedRole = displayRole === "status" ? "status" : "system";
			const noticeMessage = createMessage(taskId, normalizedRole, message);
			noticeMessage.meta = {
				hookEventName: "agent_notice",
				messageKind: noticeType,
				displayRole,
				reason,
			};
			entry.messages.push(noticeMessage);
			input.emitMessage(taskId, noticeMessage);
		}
		return;
	}

	if (agentEvent?.type === "run-finished") {
		const result = asRecord(agentEvent.result);
		const rawFinalText = typeof result?.outputText === "string" ? result.outputText.trim() : "";
		const status = typeof result?.status === "string" ? result.status : "completed";
		// A landing that succeeded ended the run itself, so the run's text is the tool's payload
		// rather than model prose — and that payload is what settles the turn. An aborted run is
		// never a landed one.
		const completion = status === "aborted" ? null : readTaskLandCompletion(rawFinalText);
		if (completion) {
			settleTaskLandCompletion(input, completion);
			return;
		}
		// Every other completing tool's payload (a time report, a *failed* landing) and a serialized
		// tool call are not prose either: the widget or the loop already tells that story, and a copy
		// here would read as if the agent had said it.
		const finalText =
			readTimeTrackingReportCompletion(rawFinalText) || !shouldWriteAssistantText(rawFinalText) ? "" : rawFinalText;
		if (finalText) {
			const message = setOrCreateAssistantMessage(entry, taskId, finalText);
			if (message) {
				input.emitMessage(taskId, message);
			} else if (!latestAssistantMessageMatches(entry, finalText)) {
				const assistantMessage = createMessage(taskId, "assistant", finalText);
				entry.messages.push(assistantMessage);
				input.emitMessage(taskId, assistantMessage);
			}
		}

		if (status === "aborted" && input.pendingTurnCancelTaskIds.has(taskId)) {
			emitTurnCanceled(input);
			return;
		}

		const summaryPatch: Partial<RuntimeTaskSessionSummary> = {
			...buildTurnFinishedSummaryPatch(entry, finalText, resolveTurnReportability(entry, input)),
			// The turn ended, so the agent's working time is booked (a no-op if already settled).
			...settleTurnTimingPatch(entry.summary),
			...(status === "aborted"
				? resolveAbortedTurnPatch(entry)
				: isPlanTurn(entry, input)
					? { state: "idle", reviewReason: null }
					: { state: "awaiting_review", reviewReason: status === "failed" ? "error" : "hook" }),
		};

		clearActiveTurnState(entry);
		emitSummary(input, summaryPatch);
		return;
	}

	if (agentEvent?.type === "done") {
		const doneText = typeof agentEvent.text === "string" ? agentEvent.text.trim() : "";
		const doneReason = typeof agentEvent.reason === "string" ? agentEvent.reason : "completed";
		// Same as `run-finished`: the SDK reports a run ending twice, and a landing that ended the
		// run carries the tool's payload as the text both times.
		const completion = doneReason === "aborted" ? null : readTaskLandCompletion(doneText);
		if (completion) {
			settleTaskLandCompletion(input, completion);
			return;
		}
		// Same as `run-finished`: a completed tool's payload and a serialized tool call are not the
		// agent's words.
		const finalText =
			readTimeTrackingReportCompletion(doneText) || !shouldWriteAssistantText(doneText) ? "" : doneText;
		if (finalText) {
			const message = setOrCreateAssistantMessage(entry, taskId, finalText);
			if (message) {
				input.emitMessage(taskId, message);
			} else if (!latestAssistantMessageMatches(entry, finalText)) {
				const assistantMessage = createMessage(taskId, "assistant", finalText);
				entry.messages.push(assistantMessage);
				input.emitMessage(taskId, assistantMessage);
			}
		}

		if (doneReason === "aborted" && input.pendingTurnCancelTaskIds.has(taskId)) {
			emitTurnCanceled(input);
			return;
		}

		const summaryPatch: Partial<RuntimeTaskSessionSummary> = {
			...buildTurnFinishedSummaryPatch(entry, finalText, resolveTurnReportability(entry, input)),
			...settleTurnTimingPatch(entry.summary),
			...(doneReason === "aborted"
				? resolveAbortedTurnPatch(entry)
				: isPlanTurn(entry, input)
					? { state: "idle", reviewReason: null }
					: { state: "awaiting_review", reviewReason: doneReason === "error" ? "error" : "hook" }),
		};

		clearActiveTurnState(entry);
		emitSummary(input, summaryPatch);
		return;
	}

	if (agentEvent?.type === "assistant-reasoning-delta") {
		stampGenerationDelta(entry);
		const reasoning = typeof agentEvent.text === "string" ? agentEvent.text : null;
		if (reasoning && reasoning.length > 0) {
			input.emitMessage(taskId, appendReasoningChunk(entry, taskId, reasoning));
			emitSummary(input, {
				state: "running",
				lastOutputAt: now(),
			});
		}
		return;
	}

	if (agentEvent?.type === "assistant-message") {
		const text = readMessagePartText(agentEvent.message, "text");
		if (text) {
			// A whole message that is a serialized tool call is the loop's machinery, never a reply.
			if (!shouldWriteAssistantText(text)) {
				entry.activeAssistantMessageId = null;
				return;
			}
			const message =
				setOrCreateAssistantMessage(entry, taskId, text) ?? createAssistantMessage(entry, taskId, text);
			input.emitMessage(taskId, message);
			entry.activeAssistantMessageId = null;
			emitAssistantTextSummary(input, text);
			return;
		}

		const reasoning = readMessagePartText(agentEvent.message, "reasoning");
		if (reasoning) {
			const message =
				setOrCreateReasoningMessage(entry, taskId, reasoning) ??
				createReasoningMessage(entry, taskId, reasoning, "reasoning_end");
			input.emitMessage(taskId, message);
			entry.activeReasoningMessageId = null;
			emitSummary(input, {
				lastOutputAt: now(),
			});
		}
		return;
	}

	if (agentEvent?.type === "content_start" && agentEvent.contentType === "reasoning") {
		stampGenerationDelta(entry);
		const reasoning = typeof agentEvent.reasoning === "string" ? agentEvent.reasoning : null;
		if (reasoning && reasoning.length > 0) {
			input.emitMessage(taskId, appendReasoningChunk(entry, taskId, reasoning));
			emitSummary(input, {
				state: "running",
				lastOutputAt: now(),
			});
		}
		return;
	}

	if (agentEvent?.type === "content_end" && agentEvent.contentType === "reasoning") {
		const reasoning = typeof agentEvent.reasoning === "string" ? agentEvent.reasoning : null;
		if (reasoning) {
			const message =
				setOrCreateReasoningMessage(entry, taskId, reasoning) ??
				createReasoningMessage(entry, taskId, reasoning, "reasoning_end");
			input.emitMessage(taskId, message);
		}
		entry.activeReasoningMessageId = null;
		emitSummary(input, {
			lastOutputAt: now(),
		});
		return;
	}

	// A tool's `emitUpdate` progress arrives as `content_update` (the runtime's own `tool-updated`
	// event is translated before it reaches Kanban), and the in-flight tool message is the only
	// thing the transcript already streams — so the land's live progress rides on it.
	if (agentEvent?.type === "content_update" && agentEvent.contentType === "tool") {
		const toolCallId = typeof agentEvent.toolCallId === "string" ? agentEvent.toolCallId : null;
		const progress = readTaskLandProgress(agentEvent.update);
		if (toolCallId && progress) {
			const updated = updateToolCallProgress(entry, { toolCallId, progress });
			if (updated) {
				input.emitMessage(taskId, updated);
			}
		}
		return;
	}

	if (agentEvent?.type === "content_start" && agentEvent.contentType === "tool") {
		const toolName = typeof agentEvent.toolName === "string" ? agentEvent.toolName : null;
		const toolCallId = typeof agentEvent.toolCallId === "string" ? agentEvent.toolCallId : null;
		const toolInput = agentEvent.input;
		// A `task_land` call with unusable arguments does no work: the tool answers the model with a
		// correctable payload and the turn continues, so no row — and no widget — may be opened. The
		// check runs before `startToolCallMessage`, so nothing is ever streamed for this call.
		if (toolCallId && toolName === TASK_LAND_TOOL_NAME && readTaskLandInputRejection(toolInput) !== null) {
			suppressToolCallMessage(entry, toolCallId);
			return;
		}
		const toolDisplay = getClineToolCallDisplay(toolName, toolInput);
		const isUserAttentionTool = isClineUserAttentionTool(toolName);
		input.emitMessage(
			taskId,
			startToolCallMessage(entry, taskId, {
				toolName,
				toolCallId,
				input: toolInput,
			}),
		);
		const summaryPatch: Partial<RuntimeTaskSessionSummary> = {
			lastOutputAt: now(),
			lastHookAt: now(),
			latestHookActivity: {
				activityText: `Using ${formatClineToolCallLabel(toolDisplay.toolName, toolDisplay.inputSummary)}`,
				toolName: toolDisplay.toolName,
				toolInputSummary: toolDisplay.inputSummary,
				finalMessage: null,
				hookEventName: "tool_call",
				notificationType: isUserAttentionTool ? "user_attention" : null,
				source: "cline-sdk",
			},
		};
		if (
			isUserAttentionTool &&
			!isPlanTurn(entry, input) &&
			(entry.summary.state === "running" || entry.summary.state === "idle")
		) {
			summaryPatch.state = "awaiting_review";
			summaryPatch.reviewReason = "hook";
			// The turn is parked on a question for the user, which is not agent working time, so
			// the clock stops here and re-arms on the next activity.
			Object.assign(summaryPatch, settleTurnTimingPatch(entry.summary));
		} else if (!isUserAttentionTool && canReturnToRunning(entry.summary.reviewReason)) {
			summaryPatch.state = "running";
			summaryPatch.reviewReason = null;
			Object.assign(summaryPatch, armTurnTimingPatch(entry.summary));
		}
		emitSummary(input, summaryPatch);
		// After the activity line, so a guard stop this call triggers is the line the card ends up
		// showing ("the agent repeated …") instead of being overwritten by "Using …".
		trackToolCallForRepeatGuard(input, { toolName, toolInput, display: toolDisplay });
		return;
	}

	if (agentEvent?.type === "content_end" && agentEvent.contentType === "tool") {
		const toolName = typeof agentEvent.toolName === "string" ? agentEvent.toolName : null;
		const toolCallId = typeof agentEvent.toolCallId === "string" ? agentEvent.toolCallId : null;
		// The rejected call from `content_start`: nothing to finish, nothing to show. The marker is
		// released here because it spans exactly this one call.
		if (toolCallId && takeSuppressedToolCall(entry, toolCallId)) {
			return;
		}
		const toolOutput = agentEvent.output;
		const toolError = typeof agentEvent.error === "string" ? agentEvent.error : null;
		const durationMs = typeof agentEvent.durationMs === "number" ? agentEvent.durationMs : null;
		const toolInput = toolCallId ? entry.toolInputByToolCallId.get(toolCallId) : undefined;
		const toolDisplay = getClineToolCallDisplay(toolName, toolInput);
		const isUserAttentionTool = isClineUserAttentionTool(toolName);
		input.emitMessage(
			taskId,
			finishToolCallMessage(entry, taskId, {
				toolName,
				toolCallId,
				output: toolOutput,
				// A failed land is an error result on purpose (that is what hands the turn back to
				// the agent), but its payload is the structure the widget renders — stage,
				// conflicting files, output tail. The message keeps that payload and leaves the
				// presentation to the widget.
				error: toolName === TASK_LAND_TOOL_NAME ? null : toolError,
				durationMs,
			}),
		);
		const summaryPatch: Partial<RuntimeTaskSessionSummary> = {
			lastOutputAt: now(),
			lastHookAt: now(),
			latestHookActivity: {
				activityText: `${toolError ? "Failed" : "Completed"} ${formatClineToolCallLabel(toolDisplay.toolName, toolDisplay.inputSummary)}`,
				toolName: toolDisplay.toolName,
				toolInputSummary: toolDisplay.inputSummary,
				finalMessage: null,
				hookEventName: "tool_result",
				notificationType: null,
				source: "cline-sdk",
			},
		};
		if (isUserAttentionTool && canReturnToRunning(entry.summary.reviewReason)) {
			summaryPatch.state = "running";
			summaryPatch.reviewReason = null;
			// The user answered, so the agent is working again: re-arm the clock.
			Object.assign(summaryPatch, armTurnTimingPatch(entry.summary));
		}
		emitSummary(input, summaryPatch);
		return;
	}

	if (agentEvent?.type === "content_end" && agentEvent.contentType === "text") {
		const text = typeof agentEvent.text === "string" ? agentEvent.text : null;
		// The completed block is whichever it was: a whole tool call is not a reply, and the
		// streamed bubble is emptied so the user never keeps half of one.
		if (text && !shouldWriteAssistantText(text)) {
			discardSerializedAssistantText(input);
			return;
		}
		if (text) {
			const message =
				setOrCreateAssistantMessage(entry, taskId, text) ?? createAssistantMessage(entry, taskId, text);
			input.emitMessage(taskId, message);
			emitAssistantTextSummary(input, text);
		} else {
			emitSummary(input, {
				lastOutputAt: now(),
			});
		}
		entry.activeAssistantMessageId = null;
		return;
	}

	if (chunkEvent?.payload.stream === "agent") {
		const chunk = chunkEvent.payload.chunk;
		if (chunk.length === 0 || isLikelySerializedAgentEventChunk(chunk)) {
			return;
		}
		input.emitMessage(taskId, appendAssistantChunk(entry, taskId, chunk));
		const fullPreviewText = normalizePreviewText(chunk);
		const previewText = toPreviewText(fullPreviewText);
		const retainedToolActivity = getRetainedClineToolActivity(entry);
		emitSummary(input, {
			state: "running",
			lastOutputAt: now(),
			lastHookAt: now(),
			latestHookActivity: {
				activityText: previewText ?? "Agent active",
				toolName: retainedToolActivity.toolName,
				toolInputSummary: retainedToolActivity.toolInputSummary,
				finalMessage: fullPreviewText,
				hookEventName: "assistant_delta",
				notificationType: null,
				source: "cline-sdk",
			},
		});
		return;
	}

	if (hookEvent) {
		const hookEventName =
			typeof hookEvent.payload.hookEventName === "string" ? hookEvent.payload.hookEventName : null;
		const toolName = typeof hookEvent.payload.toolName === "string" ? hookEvent.payload.toolName : null;
		const activityText = hookEventName && toolName ? `${hookEventName}: ${toolName}` : hookEventName;
		emitSummary(input, {
			lastHookAt: now(),
			latestHookActivity: {
				activityText,
				toolName,
				toolInputSummary: null,
				finalMessage: null,
				hookEventName,
				notificationType: null,
				source: "cline-sdk",
			},
		});
		return;
	}

	if (endedEvent) {
		// Interactive sessions emit `ended` at the end of *every* turn, not only when the session
		// dies, so this is the turn-settled boundary: the SDK raises it from
		// `completeInteractiveTurn`, immediately after the aborted run unwound and just before it
		// clears the session's `aborting` flag. Waiting on an earlier report (`done`,
		// `run-finished`, `run-failed`, terminal `error`) would let the next send race into a
		// session that still refuses input. The SDK reports every run ending twice — an agent
		// `done` and then this — which is also why the cancel marker covers the whole burst.
		input.onTurnSettled?.();
		const aborted = endedEvent.payload.reason.includes("abort") || endedEvent.payload.reason.includes("interrupt");
		if (aborted && input.pendingTurnCancelTaskIds.has(taskId)) {
			emitTurnCanceled(input);
			return;
		}
		clearActiveTurnState(entry);
		emitSummary(input, {
			...(aborted ? resolveAbortedTurnPatch(entry) : { state: "awaiting_review", reviewReason: "exit" }),
			// The turn is over once the SDK says the run ended, so book its working time.
			...settleTurnTimingPatch(entry.summary),
			lastOutputAt: now(),
		});
		return;
	}

	if (statusEvent) {
		// A session-status event describes the *session*, not a turn: the SDK upserts every new
		// session row as `status: "running"`, so a session that was merely created — an in-place
		// resume after a restart, with nothing to send — would otherwise read as a turn in flight
		// and nothing would ever settle it. Only real turn activity may claim the turn is live:
		// the agent/tool/delta events below, and the `running` summary Kanban writes itself when
		// it dispatches a turn.
		if (statusEvent.payload.status !== "running") {
			clearActiveTurnState(entry);
		}
		emitSummary(input, { lastOutputAt: now() });
	}
}

function emitSummary(input: ApplyClineSessionEventInput, patch: Partial<RuntimeTaskSessionSummary>): void {
	input.emitSummary(updateSummary(input.entry, patch));
}

/**
 * Settles a turn Kanban canceled.
 *
 * The cancel marker deliberately stays set: the SDK reports one run ending twice (an agent `done`
 * and then a session `ended`), so the marker has to cover the whole burst — and a straggler that
 * lands after the next reply was dispatched must not be mistaken for a session that died.
 */
function emitTurnCanceled(input: ApplyClineSessionEventInput): void {
	clearActiveTurnState(input.entry);
	emitSummary(input, {
		state: "idle",
		reviewReason: null,
		// A canceled turn still spent working time; book it and stop the clock.
		...settleTurnTimingPatch(input.entry.summary),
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
}

/**
 * Whether a legacy `agent` chunk is something the SDK serialized rather than model prose.
 *
 * Every chunk on that stream is `JSON.stringify(agentEvent)`, and a provider's tool-call shape can
 * land there too; neither is text the agent wrote, so neither may become a transcript message.
 */
function isLikelySerializedAgentEventChunk(chunk: string): boolean {
	const trimmed = chunk.trim();
	if (!(trimmed.startsWith("{") || trimmed.startsWith("["))) {
		return false;
	}
	if (isSerializedToolCallText(trimmed)) {
		return true;
	}
	try {
		const parsed: unknown = JSON.parse(trimmed);
		return Boolean(parsed && typeof parsed === "object" && "type" in parsed);
	} catch {
		return false;
	}
}

/** Narrow a tool's `emitUpdate` payload to the land's progress shape. */
function readTaskLandProgress(update: unknown): RuntimeTaskChatToolProgress | null {
	if (!update || typeof update !== "object") {
		return null;
	}
	const record = update as Record<string, unknown>;
	if (record.tool !== "task_land") {
		return null;
	}
	const phase = record.phase;
	if (phase !== "commit" && phase !== "integrate" && phase !== "push" && phase !== "sync" && phase !== "done") {
		return null;
	}
	return {
		phase,
		label: typeof record.label === "string" ? record.label : phase,
		elapsedMs: typeof record.elapsedMs === "number" ? record.elapsedMs : 0,
		...(typeof record.detail === "string" ? { detail: record.detail } : {}),
		...(typeof record.filesDone === "number" ? { filesDone: record.filesDone } : {}),
		...(typeof record.filesTotal === "number" ? { filesTotal: record.filesTotal } : {}),
	};
}
