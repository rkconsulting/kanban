// Owns the live SDK session host plus taskId to sessionId bindings.
// This is the runtime-facing layer for starting, looking up, resuming, and
// stopping native Cline sessions without exposing SDK details upstream.
import type {
	RuntimeClineReasoningEffort,
	RuntimeTaskImage,
	RuntimeTaskLandResponse,
	RuntimeTaskReview,
	RuntimeTaskSessionMode,
} from "../core/api-contract";
import { isHomeAgentSessionId } from "../core/home-agent-session";
import { recordTaskLandResult } from "../workspace/task-land-result-store";
import { describeCompactionConfig } from "./cline-compaction-diagnostics";
import { type KanbanClineCompactionConfig, toSdkCompactionConfig } from "./cline-compaction-settings";
import { extractClineSessionId } from "./cline-event-adapter";
import {
	type ClineMcpRuntimeService,
	type ClineMcpToolBundle,
	createClineMcpRuntimeService,
} from "./cline-mcp-runtime-service";
import { extractProviderErrorDetail } from "./cline-provider-error";
import { createKanbanClineLogger } from "./cline-runtime-logger";
import { buildSessionIdPrefix, createSessionId } from "./cline-session-state";
import { formatInterruptedToolCallRepairNotice, repairDanglingToolCalls } from "./cline-tool-history-repair";
import { CLINE_MODEL_CATALOG_DEFAULTS } from "./sdk-provider-boundary";
import {
	type ClineSdkPendingPrompt,
	type ClineSdkPersistedMessage,
	type ClineSdkPromptDelivery,
	type ClineSdkSessionHost,
	type ClineSdkSessionRecord,
	type ClineSdkStartSessionInput,
	type ClineSdkToolApprovalRequest,
	type ClineSdkToolApprovalResult,
	type ClineSdkUserInstructionService,
	createClineSdkSessionHost,
} from "./sdk-runtime-boundary";
import { createSkillCreateTool } from "./skill-create-tool";
import { createTaskHandoffTool } from "./task-handoff-tool";
import { createTaskLandTool } from "./task-land-tool";
import { createTaskToolHooks } from "./task-tool-hooks";
import { createTimeTrackingReportTool, type TimeTrackingReportToolInput } from "./time-tracking-tool";

export { CLINE_MODEL_CATALOG_DEFAULTS } from "./sdk-provider-boundary";

const DEFAULT_CLINE_MAX_CONSECUTIVE_MISTAKES = 6;

interface ClineSessionHostBoundary {
	start(input: ClineSdkStartSessionInput): Promise<{ sessionId: string; result?: unknown }>;
	send(input: Parameters<ClineSdkSessionHost["send"]>[0]): Promise<unknown>;
	stop(sessionId: string): Promise<void>;
	abort(sessionId: string): Promise<void>;
	delete(sessionId: string): Promise<boolean>;
	dispose(reason?: string): Promise<void>;
	get(sessionId: string): Promise<ClineSdkSessionRecord | undefined>;
	list(limit?: number): Promise<ClineSdkSessionRecord[]>;
	update?(
		sessionId: string,
		updates: {
			prompt?: string | null;
			metadata?: Record<string, unknown> | null;
			title?: string | null;
		},
	): Promise<{ updated: boolean }>;
	readMessages(sessionId: string): Promise<ClineSdkPersistedMessage[]>;
	/**
	 * Prompts the SDK is still holding for the session. This is how Kanban tells a delivered
	 * prompt from one the SDK threw away: `abort()` clears the whole queue without reporting it,
	 * and `enqueue` silently drops a prompt that arrives while the session is aborting.
	 */
	pendingPrompts?: { list(input: { sessionId: string }): Promise<ClineSdkPendingPrompt[]> };
	subscribe(listener: (event: unknown) => void): () => void;
}

function toSdkUserImages(images?: RuntimeTaskImage[]): string[] | undefined {
	if (!images || images.length === 0) {
		return undefined;
	}
	const userImages = images
		.map((image) => {
			const mimeType = image.mimeType.trim();
			// A stored image is hydrated by the start handler before it reaches here; one that is
			// still keyed has no bytes to send, so it is skipped rather than sent as an empty URL.
			const data = image.data?.trim();
			if (!mimeType || !data) {
				return null;
			}
			return `data:${mimeType};base64,${data}`;
		})
		.filter((image): image is string => image !== null);
	return userImages.length > 0 ? userImages : undefined;
}

export interface StartClineSessionRuntimeRequest {
	taskId: string;
	cwd: string;
	prompt: string;
	/** Normalized Kanban task title; persisted to SDK session metadata when supported. */
	taskTitle?: string;
	initialMessages?: ClineSdkPersistedMessage[];
	images?: RuntimeTaskImage[];
	providerId: string;
	modelId: string;
	mode?: RuntimeTaskSessionMode;
	apiKey?: string | null;
	baseUrl?: string | null;
	reasoningEffort?: RuntimeClineReasoningEffort | null;
	systemPrompt: string;
	userInstructionService?: ClineSdkUserInstructionService;
	requestToolApproval?: (request: ClineSdkToolApprovalRequest) => Promise<ClineSdkToolApprovalResult>;
	/** Proactive context compaction config forwarded to the SDK session (config.compaction). */
	compaction?: KanbanClineCompactionConfig;
	/** Canonical main repo root; the land tool fast-forwards this checkout. */
	workspacePath?: string;
	/** Task base branch, for the land tool. */
	baseRef?: string;
	/** Called once per land the tool completes, for the summary the card reads. */
	onTaskLandResult?: (result: RuntimeTaskLandResponse) => void;
	/** Called once per landed commit with its review. */
	onTaskLandReview?: (review: RuntimeTaskReview) => void;
	/** Called once per finalized time report the tool writes. */
	onTimeReport?: (input: TimeTrackingReportToolInput) => Promise<void> | void;
}

export interface StartClineSessionRuntimeResult {
	sessionId: string;
	result: unknown;
	warnings?: string[];
}

export interface ClinePersistedTaskSessionSnapshot {
	record: ClineSdkSessionRecord;
	messages: ClineSdkPersistedMessage[];
}

export interface ClineSessionRuntime {
	startTaskSession(request: StartClineSessionRuntimeRequest): Promise<StartClineSessionRuntimeResult>;
	restartTaskSession(input: {
		taskId: string;
		prompt: string;
		initialMessages?: ClineSdkPersistedMessage[];
		images?: RuntimeTaskImage[];
		mode?: RuntimeTaskSessionMode;
	}): Promise<StartClineSessionRuntimeResult>;
	sendTaskSessionInput(
		taskId: string,
		prompt: string,
		mode?: RuntimeTaskSessionMode,
		images?: RuntimeTaskImage[],
		/** How the SDK should deliver the prompt; omit for a plain new turn. */
		delivery?: ClineSdkPromptDelivery,
	): Promise<unknown>;
	resumeTaskSession(taskId: string): Promise<ClinePersistedTaskSessionSnapshot | null>;
	stopTaskSession(taskId: string): Promise<void>;
	abortTaskSession(taskId: string): Promise<void>;
	clearTaskSessions(taskId: string): Promise<void>;
	getTaskSessionId(taskId: string): string | null;
	getTaskProviderId(taskId: string): string | null;
	canRestartTaskSession(taskId: string): boolean;
	/**
	 * Reads a task's persisted conversation. Without a `sessionId` this is the conversation the task
	 * is currently bound to (or its newest one); with one it is that prong's history, which is how a
	 * fork or a prong switch reads a branch that is not the active session.
	 */
	readPersistedTaskSession(taskId: string, sessionId?: string): Promise<ClinePersistedTaskSessionSnapshot | null>;
	/** Prompts the SDK still holds for this task's session; empty when it holds none (or is gone). */
	listSessionPendingPrompts(taskId: string): Promise<ClineSdkPendingPrompt[]>;
	dispose(): Promise<void>;
}

export interface CreateInMemoryClineSessionRuntimeOptions {
	onTaskEvent?: (taskId: string, event: unknown) => void;
	/** Verbose provider text the SDK logger reported for a task, if any. */
	onProviderErrorDetail?: (taskId: string, detail: string) => void;
	createSessionHost?: () => Promise<ClineSessionHostBoundary>;
	createMcpRuntimeService?: () => ClineMcpRuntimeService;
}

// Best-effort: write the Kanban task title to the SDK session metadata so external session
// lists (e.g. the Cline extension) show a human-readable name. Kanban never reads this back.
async function persistKanbanTitleToClineSessionMetadata(
	sessionHost: ClineSessionHostBoundary,
	sessionId: string,
	taskTitle: string | undefined,
): Promise<void> {
	const title = taskTitle?.trim();
	if (!title) return;
	try {
		await sessionHost.update?.(sessionId, { title });
	} catch {
		// Best-effort only — Kanban board title remains canonical regardless.
	}
}

// Own the SDK session host plus the taskId <-> sessionId bindings so higher layers can stay task-oriented.
export class InMemoryClineSessionRuntime implements ClineSessionRuntime {
	private readonly onTaskEvent: ((taskId: string, event: unknown) => void) | null;
	private readonly onProviderErrorDetail: ((taskId: string, detail: string) => void) | null;
	private readonly createSessionHost: () => Promise<ClineSessionHostBoundary>;
	private readonly clineMcpRuntimeService: ClineMcpRuntimeService;
	private readonly sessionIdByTaskId = new Map<string, string>();
	private readonly taskIdBySessionId = new Map<string, string>();
	private readonly lastStartRequestByTaskId = new Map<
		string,
		Omit<StartClineSessionRuntimeRequest, "prompt" | "images" | "initialMessages">
	>();
	private readonly mcpToolBundleByTaskId = new Map<string, ClineMcpToolBundle>();
	private sessionHostPromise: Promise<ClineSessionHostBoundary> | null = null;

	constructor(options: CreateInMemoryClineSessionRuntimeOptions = {}) {
		this.onTaskEvent = options.onTaskEvent ?? null;
		this.onProviderErrorDetail = options.onProviderErrorDetail ?? null;
		this.createSessionHost = options.createSessionHost ?? createClineSdkSessionHost;
		const createMcpRuntimeService = options.createMcpRuntimeService ?? createClineMcpRuntimeService;
		this.clineMcpRuntimeService = createMcpRuntimeService();
	}

	async startTaskSession(request: StartClineSessionRuntimeRequest): Promise<StartClineSessionRuntimeResult> {
		const requestedSessionId = createSessionId(request.taskId);
		const resolvedMode: RuntimeTaskSessionMode = request.mode ?? "act";
		this.lastStartRequestByTaskId.set(request.taskId, {
			taskId: request.taskId,
			cwd: request.cwd,
			providerId: request.providerId,
			modelId: request.modelId,
			mode: resolvedMode,
			apiKey: request.apiKey,
			baseUrl: request.baseUrl,
			reasoningEffort: request.reasoningEffort,
			systemPrompt: request.systemPrompt,
			taskTitle: request.taskTitle,
			userInstructionService: request.userInstructionService,
			requestToolApproval: request.requestToolApproval,
			compaction: request.compaction,
			// The land tool is created per start, so a restart must carry everything it is built
			// from: the repo/worktree/base ref *and* its callbacks. Without them the restarted
			// session has no `task_land` tool at all, and one built without the callbacks still
			// writes the durable record but never records `lastLand` or settles the turn.
			workspacePath: request.workspacePath,
			baseRef: request.baseRef,
			onTaskLandResult: request.onTaskLandResult,
			onTaskLandReview: request.onTaskLandReview,
			// Same reasoning as the land tool: the time-tracking tool is rebuilt per start, so a
			// restart must keep its writer or the finalize turn would report success into nothing.
			onTimeReport: request.onTimeReport,
		});
		this.bindTaskSession(request.taskId, requestedSessionId);

		let mcpToolBundle: ClineMcpToolBundle | null = null;
		let startWarnings: string[] = [];
		try {
			mcpToolBundle = await this.clineMcpRuntimeService.createToolBundle();
			startWarnings = mcpToolBundle.warnings;
		} catch (error) {
			mcpToolBundle = null;
			const message = error instanceof Error ? error.message.trim() : String(error);
			if (message.length > 0) {
				startWarnings = [`Failed to load MCP tools: ${message}`];
			}
		}
		this.replaceTaskMcpToolBundle(request.taskId, mcpToolBundle);
		// The land tool is a Kanban-owned tool call, executed by the runtime with no shell budget, so a
		// land can run the repository's checks for as long as they take. Home sidebar sessions have no
		// task worktree and no base ref, so they never get it.
		const landTool =
			!isHomeAgentSessionId(request.taskId) && request.workspacePath?.trim() && request.baseRef?.trim()
				? createTaskLandTool({
						taskId: request.taskId,
						worktreePath: request.cwd,
						repoPath: request.workspacePath.trim(),
						baseRef: request.baseRef.trim(),
						onResult: (result, report) => {
							void recordTaskLandResult(result, report);
							request.onTaskLandResult?.(result);
						},
						onReview: (review) => {
							request.onTaskLandReview?.(review);
						},
					})
				: null;
		// The finalize turn answers with structured sections through this tool. Kanban executes the
		// write, so a report is either recorded whole or reported back as a failure the agent can fix.
		const timeReportTool =
			!isHomeAgentSessionId(request.taskId) && request.workspacePath?.trim() && request.onTimeReport
				? createTimeTrackingReportTool({
						onReport: async (input) => {
							await request.onTimeReport?.(input);
						},
					})
				: null;
		// Filing a follow-up in another project is a tool call, not a shell command: it creates
		// the task through the same guards as the CLI, starts it when the project's policy says
		// so, and returns one link per task for the transcript widget.
		const handoffTool =
			!isHomeAgentSessionId(request.taskId) && request.workspacePath?.trim()
				? createTaskHandoffTool({
						taskId: request.taskId,
						worktreePath: request.cwd,
						repoPath: request.workspacePath.trim(),
					})
				: null;
		// Authoring a skill is a Kanban-owned write, so the tool is offered wherever the agent
		// works: a task worktree (the skill lands with the task) or the home chat (global scope).
		const skillTool = request.cwd ? createSkillCreateTool({ cwd: request.cwd }) : null;
		const extraTools = [
			...(mcpToolBundle?.tools ?? []),
			...(landTool ? [landTool] : []),
			...(timeReportTool ? [timeReportTool] : []),
			...(handoffTool ? [handoffTool] : []),
			...(skillTool ? [skillTool] : []),
		];
		const hasExtraTools = extraTools.length > 0;
		const hasCompletingTools = Boolean(landTool || timeReportTool);

		// A turn cut off mid-tool leaves a `tool_use` with no `tool_result`, which the AI SDK refuses
		// to build a request from. The stored session cannot be rewritten, so every copy Kanban hands
		// over is repaired here — the one seam every start, restore and cold start passes through.
		const repairedHistory = request.initialMessages ? repairDanglingToolCalls(request.initialMessages) : null;
		if (repairedHistory && repairedHistory.discardedToolCallIds.length > 0) {
			startWarnings = [
				...startWarnings,
				formatInterruptedToolCallRepairNotice(repairedHistory.discardedToolCallIds.length),
			];
		}

		const sessionHost = await this.ensureSessionHost();
		const userImages = toSdkUserImages(request.images);
		const shouldSendInitialTurn = request.prompt.trim().length > 0 || Boolean(userImages?.length);
		// One line per session: without it "compaction never fired" is unanswerable from the log,
		// because the SDK's pre-turn hook logs only a compaction it actually performed.
		const runtimeLogger = createKanbanClineLogger(
			{
				runtime: "kanban",
				taskId: request.taskId,
				requestedSessionId,
				providerId: request.providerId,
				modelId: request.modelId,
			},
			{
				onError: (error: unknown) => this.reportProviderErrorDetail(request.taskId, error),
			},
		);
		// `log` files at info: the default level must show it, or the one line that explains a
		// compaction decision is the one line the operator cannot see.
		runtimeLogger.log("Cline compaction config", {
			...describeCompactionConfig(request.compaction, null),
		});
		let startResult: Awaited<ReturnType<ClineSessionHostBoundary["start"]>>;
		try {
			// Hub-backed SDK hosts create the interactive session in start; the first turn runs through send.
			startResult = await sessionHost.start({
				config: {
					sessionId: requestedSessionId,
					providerId: request.providerId,
					modelId: request.modelId,
					apiKey: request.apiKey?.trim() || undefined,
					baseUrl: request.baseUrl?.trim() || undefined,
					reasoningEffort:
						request.reasoningEffort === null
							? ("none" as ClineSdkStartSessionInput["config"]["reasoningEffort"])
							: (request.reasoningEffort ?? undefined),
					cwd: request.cwd,
					mode: resolvedMode,
					enableTools: true,
					enableSpawnAgent: false,
					enableAgentTeams: false,
					...(hasExtraTools ? { disableMcpSettingsTools: true } : {}),
					execution: {
						maxConsecutiveMistakes: DEFAULT_CLINE_MAX_CONSECUTIVE_MISTAKES,
					},
					systemPrompt: request.systemPrompt,
					// `retentionRatio` is Kanban's own reduction target and must not reach the SDK.
					...(request.compaction ? { compaction: toSdkCompactionConfig(request.compaction) } : {}),
				},
				initialMessages: repairedHistory?.messages ?? request.initialMessages,
				interactive: true,
				localRuntime: {
					modelCatalogDefaults: CLINE_MODEL_CATALOG_DEFAULTS,
					...(request.userInstructionService ? { userInstructionService: request.userInstructionService } : {}),
					// Let the runtime build its own skills extension from the service above: that
					// registers the `skills` tool (with the available-skill catalog in its
					// description) and the `/slug` commands. Skills only — rules are injected by
					// Kanban itself, and declaring them here would duplicate that block.
					configExtensions: ["skills"],
					logger: runtimeLogger,
					...(hasExtraTools ? { extraTools } : {}),
					// A completing tool ends the run on a returned result, so a failed payload has to
					// be re-reported as an error (`lifecycle.completesRun` only looks at `isError`).
					// Only a task session has these tools at all.
					...(hasCompletingTools ? { hooks: createTaskToolHooks() } : {}),
				},
				...(request.requestToolApproval
					? { capabilities: { requestToolApproval: request.requestToolApproval } }
					: {}),
			});
		} catch (error) {
			this.clearTaskSessionBinding(request.taskId, requestedSessionId);
			await this.releaseTaskMcpToolBundle(request.taskId);
			throw error;
		}

		this.bindTaskSession(request.taskId, startResult.sessionId);
		if (startResult.sessionId !== requestedSessionId) {
			this.taskIdBySessionId.delete(requestedSessionId);
		}

		let result: unknown = startResult.result ?? null;
		if (shouldSendInitialTurn) {
			try {
				result = await sessionHost.send({
					sessionId: startResult.sessionId,
					prompt: request.prompt,
					userImages,
				});
			} catch (error) {
				this.clearTaskSessionBinding(request.taskId, startResult.sessionId);
				await this.releaseTaskMcpToolBundle(request.taskId);
				throw error;
			}
		}

		await persistKanbanTitleToClineSessionMetadata(sessionHost, startResult.sessionId, request.taskTitle);

		return {
			sessionId: startResult.sessionId,
			result,
			...(startWarnings.length > 0 ? { warnings: startWarnings } : {}),
		};
	}

	async restartTaskSession(input: {
		taskId: string;
		prompt: string;
		initialMessages?: ClineSdkPersistedMessage[];
		images?: RuntimeTaskImage[];
		mode?: RuntimeTaskSessionMode;
	}): Promise<StartClineSessionRuntimeResult> {
		const lastStartRequest = this.lastStartRequestByTaskId.get(input.taskId);
		if (!lastStartRequest) {
			throw new Error(`No previous Cline session config is available for task ${input.taskId}.`);
		}

		return await this.startTaskSession({
			...lastStartRequest,
			prompt: input.prompt,
			initialMessages: input.initialMessages,
			images: input.images,
			mode: input.mode ?? lastStartRequest.mode,
		});
	}

	async sendTaskSessionInput(
		taskId: string,
		prompt: string,
		mode?: RuntimeTaskSessionMode,
		images?: RuntimeTaskImage[],
		delivery?: ClineSdkPromptDelivery,
	): Promise<unknown> {
		const sessionId = this.sessionIdByTaskId.get(taskId);
		if (!sessionId) {
			throw new Error(`No active Cline session for task ${taskId}.`);
		}
		const sessionHost = await this.ensureSessionHost();
		if (mode) {
			this.updateActiveSessionMode(sessionHost, sessionId, mode);
			this.updateLastStartRequestMode(taskId, mode);
		}
		try {
			return await sessionHost.send({
				sessionId,
				prompt,
				userImages: toSdkUserImages(images),
				...(delivery ? { delivery } : {}),
			});
		} catch (error) {
			await this.discardDeadSessionBinding(taskId, sessionId, error);
			throw error;
		}
	}

	async resumeTaskSession(taskId: string): Promise<ClinePersistedTaskSessionSnapshot | null> {
		const sessionHost = await this.ensureSessionHost();
		const record = await this.findPersistedTaskSessionRecord(taskId, sessionHost);
		if (!record) {
			return null;
		}
		this.bindTaskSession(taskId, record.sessionId);
		const messages = await sessionHost.readMessages(record.sessionId);
		return {
			record,
			messages,
		};
	}

	async stopTaskSession(taskId: string): Promise<void> {
		const sessionId = this.sessionIdByTaskId.get(taskId);
		if (!sessionId) {
			await this.releaseTaskMcpToolBundle(taskId);
			return;
		}
		const sessionHost = await this.ensureSessionHost();
		try {
			await sessionHost.stop(sessionId);
			this.clearTaskSessionBinding(taskId, sessionId);
		} catch (error) {
			const persistedRecord = await sessionHost.get(sessionId).catch(() => undefined);
			if (!persistedRecord) {
				this.clearTaskSessionBinding(taskId, sessionId);
			}
			throw error;
		} finally {
			await this.releaseTaskMcpToolBundle(taskId);
		}
	}

	async abortTaskSession(taskId: string): Promise<void> {
		const sessionId = this.sessionIdByTaskId.get(taskId);
		if (!sessionId) {
			await this.releaseTaskMcpToolBundle(taskId);
			return;
		}
		const sessionHost = await this.ensureSessionHost();
		try {
			// The SDK aborts the in-flight run but keeps the interactive session alive, so
			// the task stays bound and the next message continues on the same session.
			await sessionHost.abort(sessionId);
		} catch (error) {
			await this.discardDeadSessionBinding(taskId, sessionId, error);
			throw error;
		}
	}

	async clearTaskSessions(taskId: string): Promise<void> {
		const sessionHost = await this.ensureSessionHost();
		const sessionIdPrefix = buildSessionIdPrefix(taskId);
		const records = await sessionHost.list();
		const matchingSessionIds = new Set(
			records.filter((record) => record.sessionId.startsWith(sessionIdPrefix)).map((record) => record.sessionId),
		);
		const activeSessionId = this.sessionIdByTaskId.get(taskId);
		if (activeSessionId) {
			matchingSessionIds.add(activeSessionId);
			await sessionHost.abort(activeSessionId).catch(() => undefined);
		}

		for (const sessionId of matchingSessionIds) {
			await sessionHost.delete(sessionId).catch(() => false);
			this.taskIdBySessionId.delete(sessionId);
		}
		this.clearTaskSessionBinding(taskId);
		await this.releaseTaskMcpToolBundle(taskId);
	}

	getTaskSessionId(taskId: string): string | null {
		return this.sessionIdByTaskId.get(taskId) ?? null;
	}

	getTaskProviderId(taskId: string): string | null {
		return this.lastStartRequestByTaskId.get(taskId)?.providerId ?? null;
	}

	canRestartTaskSession(taskId: string): boolean {
		return this.lastStartRequestByTaskId.has(taskId);
	}

	async readPersistedTaskSession(
		taskId: string,
		sessionId?: string,
	): Promise<ClinePersistedTaskSessionSnapshot | null> {
		const sessionHost = await this.ensureSessionHost();
		const record = await this.findPersistedTaskSessionRecord(taskId, sessionHost, sessionId);
		if (!record) {
			return null;
		}
		const messages = await sessionHost.readMessages(record.sessionId);
		return {
			record,
			messages,
		};
	}

	/**
	 * The prompts the SDK is still holding for this task's session. An empty list is meaningful:
	 * a prompt Kanban dispatched and cannot find here was thrown away (`abort()` clears the queue,
	 * and a prompt that arrives while the session is aborting is dropped on the floor).
	 */
	async listSessionPendingPrompts(taskId: string): Promise<ClineSdkPendingPrompt[]> {
		const sessionId = this.sessionIdByTaskId.get(taskId);
		if (!sessionId) {
			return [];
		}
		const sessionHost = await this.ensureSessionHost();
		if (!sessionHost.pendingPrompts) {
			return [];
		}
		return await sessionHost.pendingPrompts.list({ sessionId }).catch(() => []);
	}

	async dispose(): Promise<void> {
		const hostPromise = this.sessionHostPromise;
		this.sessionHostPromise = null;
		if (hostPromise) {
			try {
				const host = await hostPromise;
				await host.dispose("kanban-runtime-dispose");
			} catch {
				// Ignore host disposal errors.
			}
		}
		this.sessionIdByTaskId.clear();
		this.taskIdBySessionId.clear();
		this.lastStartRequestByTaskId.clear();

		const mcpBundles = [...this.mcpToolBundleByTaskId.values()];
		this.mcpToolBundleByTaskId.clear();
		await Promise.all(
			mcpBundles.map(async (bundle) => {
				await bundle.dispose().catch(() => undefined);
			}),
		);
	}

	private replaceTaskMcpToolBundle(taskId: string, bundle: ClineMcpToolBundle | null): void {
		const current = this.mcpToolBundleByTaskId.get(taskId);
		if (current) {
			void current.dispose().catch(() => undefined);
			this.mcpToolBundleByTaskId.delete(taskId);
		}
		if (bundle) {
			this.mcpToolBundleByTaskId.set(taskId, bundle);
		}
	}

	private async releaseTaskMcpToolBundle(taskId: string): Promise<void> {
		const current = this.mcpToolBundleByTaskId.get(taskId);
		if (!current) {
			return;
		}
		this.mcpToolBundleByTaskId.delete(taskId);
		await current.dispose().catch(() => undefined);
	}

	private bindTaskSession(taskId: string, sessionId: string): void {
		const previousSessionId = this.sessionIdByTaskId.get(taskId);
		if (previousSessionId) {
			this.taskIdBySessionId.delete(previousSessionId);
		}
		this.sessionIdByTaskId.set(taskId, sessionId);
		this.taskIdBySessionId.set(sessionId, taskId);
	}

	private clearTaskSessionBinding(taskId: string, sessionId?: string): void {
		const activeSessionId = this.sessionIdByTaskId.get(taskId);
		if (!activeSessionId) {
			return;
		}
		if (sessionId && activeSessionId !== sessionId) {
			return;
		}
		this.sessionIdByTaskId.delete(taskId);
		this.taskIdBySessionId.delete(activeSessionId);
	}

	private async findPersistedTaskSessionRecord(
		taskId: string,
		sessionHost: ClineSessionHostBoundary,
		pinnedSessionId?: string,
	): Promise<ClineSdkSessionRecord | null> {
		if (pinnedSessionId?.trim()) {
			// A prong's history lives in whichever session last held it. A record that belongs to
			// another task is never returned, because a prong pointer must not reach across tasks.
			const pinned = await sessionHost.get(pinnedSessionId.trim()).catch(() => null);
			if (pinned?.sessionId.startsWith(buildSessionIdPrefix(taskId))) {
				return pinned;
			}
			return null;
		}
		const activeSessionId = this.sessionIdByTaskId.get(taskId);
		if (activeSessionId) {
			const activeRecord = (await sessionHost.get(activeSessionId)) ?? null;
			if (activeRecord) {
				return activeRecord;
			}
		}

		const sessionIdPrefix = buildSessionIdPrefix(taskId);
		const records: ClineSdkSessionRecord[] = await sessionHost.list();
		const matchingRecord = records
			.filter((record: ClineSdkSessionRecord) => record.sessionId.startsWith(sessionIdPrefix))
			.sort((left: ClineSdkSessionRecord, right: ClineSdkSessionRecord) => {
				const leftTimestamp = Date.parse(left.updatedAt || left.startedAt);
				const rightTimestamp = Date.parse(right.updatedAt || right.startedAt);
				return rightTimestamp - leftTimestamp;
			})[0];
		return matchingRecord ?? null;
	}

	private async ensureSessionHost(): Promise<ClineSessionHostBoundary> {
		if (!this.sessionHostPromise) {
			this.sessionHostPromise = this.createSessionHost().then((sessionHost: ClineSessionHostBoundary) => {
				sessionHost.subscribe((event: unknown) => {
					this.handleSessionEvent(event);
				});
				return sessionHost;
			});
		}
		return await this.sessionHostPromise;
	}

	private updateActiveSessionMode(
		sessionHost: ClineSessionHostBoundary,
		sessionId: string,
		mode: RuntimeTaskSessionMode,
	): void {
		const hostWithSessions = sessionHost as unknown as {
			sessions?: Map<string, { config?: { mode?: RuntimeTaskSessionMode } }>;
		};
		const activeSession = hostWithSessions.sessions?.get(sessionId);
		if (activeSession?.config) {
			activeSession.config.mode = mode;
		}
	}

	private updateLastStartRequestMode(taskId: string, mode: RuntimeTaskSessionMode): void {
		const lastStartRequest = this.lastStartRequestByTaskId.get(taskId);
		if (!lastStartRequest) {
			return;
		}
		this.lastStartRequestByTaskId.set(taskId, {
			...lastStartRequest,
			mode,
		});
	}

	/**
	 * The SDK reports a stream failure to the logger with the untouched error
	 * object, then emits an `error` agent event whose message has already been
	 * flattened to the provider's top-level text. Keep the readable detail from
	 * the logger call so the task summary can show it instead.
	 */
	private reportProviderErrorDetail(taskId: string, error: unknown): void {
		if (!this.onProviderErrorDetail) {
			return;
		}
		const detail = extractProviderErrorDetail(error);
		if (!detail) {
			return;
		}
		this.onProviderErrorDetail(taskId, detail);
	}

	private handleSessionEvent(event: unknown): void {
		const sessionId = extractClineSessionId(event);
		if (!sessionId) {
			return;
		}
		const taskId = this.taskIdBySessionId.get(sessionId);
		if (!taskId) {
			return;
		}
		// `ended` marks the end of a turn for interactive sessions; the SDK keeps the
		// session (and its MCP tool bundle) alive so follow-up messages share history.
		if (this.onTaskEvent) {
			this.onTaskEvent(taskId, event);
		}
	}

	/**
	 * Drops a task binding whose SDK session no longer exists. The SDK surfaces this as a
	 * plain `session not found` error instead of a typed one, so the message is matched and
	 * the next send rebinds from the persisted session instead of failing forever.
	 */
	private async discardDeadSessionBinding(taskId: string, sessionId: string, error: unknown): Promise<void> {
		if (!isMissingClineSessionError(error)) {
			return;
		}
		this.clearTaskSessionBinding(taskId, sessionId);
		await this.releaseTaskMcpToolBundle(taskId);
	}
}

function isMissingClineSessionError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
	return /session not found|no active cline session|unknown session/i.test(message);
}

export function createInMemoryClineSessionRuntime(
	options: CreateInMemoryClineSessionRuntimeOptions = {},
): ClineSessionRuntime {
	return new InMemoryClineSessionRuntime(options);
}
