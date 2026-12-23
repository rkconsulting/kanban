// Streams live runtime state to browser clients over websocket.
// It listens to terminal and native Cline updates, normalizes them into the
// shared API contract, and fans out snapshots and deltas.
//
// One socket carries every project: a client subscribes to a workspace for the *large* frames
// (the board snapshot, workspace state, chat deltas), while session frames are workspace-tagged
// and delivered globally — a stopped turn or a waiting turn guard in a project the user is not
// looking at still has to reach them, and the session summary is tiny.
import type { IncomingMessage } from "node:http";
import { WebSocket, WebSocketServer } from "ws";
import type { ClineTaskMessage, ClineTaskSessionService } from "../cline-sdk/cline-task-session-service";
import type {
	RuntimeClineMcpServerAuthStatus,
	RuntimeStateStreamClineSessionContextUpdatedMessage,
	RuntimeStateStreamErrorMessage,
	RuntimeStateStreamHandoffTasksMessage,
	RuntimeStateStreamMcpAuthUpdatedMessage,
	RuntimeStateStreamMessage,
	RuntimeStateStreamProjectsMessage,
	RuntimeStateStreamSnapshotMessage,
	RuntimeStateStreamTaskChatClearedMessage,
	RuntimeStateStreamTaskChatMessage,
	RuntimeStateStreamTaskReadyForReviewMessage,
	RuntimeStateStreamTaskSessionsMessage,
	RuntimeStateStreamWorkspaceMetadataMessage,
	RuntimeStateStreamWorkspaceStateMessage,
	RuntimeTaskSessionSummary,
	RuntimeWorkspaceStateResponse,
} from "../core/api-contract";
import { reportRuntimeWarning } from "../core/runtime-logger";
import { listHandoffTaskWatchesForWorkspace } from "../state/task-handoff-tracking";
import type { TerminalSessionManager } from "../terminal/session-manager";
import { buildHandoffTaskStatusSignature, resolveHandoffTaskStatuses } from "../workspace/task-handoff-status";
import { createLiveSessionSummaries } from "./live-session-summaries";
import { buildProjectActivitySignature, createRunningTaskTracker, withRunningTaskCounts } from "./running-task-tracker";
import { createWorkspaceMetadataMonitor } from "./workspace-metadata-monitor";
import type { ResolvedWorkspaceStreamTarget, WorkspaceRegistry } from "./workspace-registry";

const TASK_SESSION_STREAM_BATCH_MS = 150;
// Chat deltas mutate the same message id while streaming; coalescing them keeps
// websocket frames and client re-renders bounded without changing semantics.
const TASK_CHAT_STREAM_BATCH_MS = 60;

export interface DisposeRuntimeStateWorkspaceOptions {
	disconnectClients?: boolean;
	closeClientErrorMessage?: string;
}

export interface CreateRuntimeStateHubDependencies {
	workspaceRegistry: Pick<
		WorkspaceRegistry,
		"resolveWorkspaceForStream" | "buildProjectsPayload" | "buildWorkspaceStateSnapshot" | "getWorkspacePathById"
	>;
}

export interface RuntimeStateHub {
	trackTerminalManager: (workspaceId: string, manager: TerminalSessionManager) => void;
	trackClineTaskSessionService: (workspaceId: string, workspacePath: string, service: ClineTaskSessionService) => void;
	/**
	 * Every session summary of every tracked owner, for runtime work that must happen for **all**
	 * projects rather than only the one the browser is streaming (auto-continue's trigger). Called
	 * from the same funnel that feeds the running counts, so a listener sees exactly what a client
	 * connected to that project would see.
	 */
	onTaskSessionSummary: (listener: (workspaceId: string, summary: RuntimeTaskSessionSummary) => void) => () => void;
	broadcastTaskChatMessage: (workspaceId: string, taskId: string, message: ClineTaskMessage) => void;
	broadcastTaskChatCleared: (workspaceId: string, taskId: string) => void;
	handleUpgrade: (
		request: IncomingMessage,
		socket: Parameters<WebSocketServer["handleUpgrade"]>[1],
		head: Buffer,
		context: {
			requestedWorkspaceId: string | null;
		},
	) => void;
	disposeWorkspace: (workspaceId: string, options?: DisposeRuntimeStateWorkspaceOptions) => void;
	broadcastRuntimeWorkspaceStateUpdated: (workspaceId: string, workspacePath: string) => Promise<void>;
	broadcastRuntimeProjectsUpdated: (preferredCurrentProjectId: string | null) => Promise<void>;
	broadcastClineMcpAuthStatusesUpdated: (statuses: RuntimeClineMcpServerAuthStatus[]) => void;
	bumpClineSessionContextVersion: () => void;
	broadcastTaskReadyForReview: (workspaceId: string, taskId: string) => void;
	close: () => Promise<void>;
}

export function createRuntimeStateHub(deps: CreateRuntimeStateHubDependencies): RuntimeStateHub {
	const terminalSummaryUnsubscribeByWorkspaceId = new Map<string, () => void>();
	const clineSummaryUnsubscribeByWorkspaceId = new Map<string, () => void>();
	const clineMessageUnsubscribeByWorkspaceId = new Map<string, () => void>();
	const clinePreviousSummaryByWorkspaceId = new Map<string, Map<string, RuntimeTaskSessionSummary>>();
	const pendingTaskSessionSummariesByWorkspaceId = new Map<string, Map<string, RuntimeTaskSessionSummary>>();
	const taskSessionBroadcastTimersByWorkspaceId = new Map<string, NodeJS.Timeout>();
	const taskChatBroadcastTimersByWorkspaceId = new Map<string, NodeJS.Timeout>();
	const pendingTaskChatMessagesByWorkspaceId = new Map<string, Map<string, Map<string, ClineTaskMessage>>>();
	const runtimeStateClientsByWorkspaceId = new Map<string, Set<WebSocket>>();
	const runtimeStateClients = new Set<WebSocket>();
	const runtimeStateWorkspaceIdByClient = new Map<WebSocket, string>();
	let clineSessionContextVersion = 0;
	// Broadcasts are rebuilt from disk state and re-rendered by every client, so
	// identical payloads must not be re-sent. Project counts change far less often
	// than the session summaries that trigger the rebuild.
	let lastProjectsPayloadSignature: string | null = null;
	const lastWorkspaceStateSignatureByWorkspaceId = new Map<string, string>();
	// Frames for a handed-off task only change when its column or session does; an unchanged
	// snapshot must not be re-sent on every checkpoint broadcast.
	const lastHandoffStatusSignatureByWorkspaceId = new Map<string, string>();
	// Live per-project counts for the sidebar, fed by every summary of every tracked owner.
	const runningTaskTracker = createRunningTaskTracker();
	// The latest summary of every task of every tracked owner. One socket now carries every
	// project's session frames, so this is both what a connecting client is replayed and what a
	// frame for a project nobody has open is built from.
	const liveSessionSummaries = createLiveSessionSummaries();
	// Runtime features that must see every project's summaries, not just the streamed one.
	const taskSessionSummaryListeners = new Set<(workspaceId: string, summary: RuntimeTaskSessionSummary) => void>();
	const runtimeStateWebSocketServer = new WebSocketServer({ noServer: true });
	const workspaceMetadataMonitor = createWorkspaceMetadataMonitor({
		onMetadataUpdated: (workspaceId, workspaceMetadata) => {
			const clients = runtimeStateClientsByWorkspaceId.get(workspaceId);
			if (!clients || clients.size === 0) {
				return;
			}
			const payload: RuntimeStateStreamWorkspaceMetadataMessage = {
				type: "workspace_metadata_updated",
				workspaceId,
				workspaceMetadata,
			};
			for (const client of clients) {
				sendRuntimeStateMessage(client, payload);
			}
		},
	});

	const sendRuntimeStateMessage = (client: WebSocket, payload: RuntimeStateStreamMessage) => {
		if (client.readyState !== WebSocket.OPEN) {
			return;
		}
		try {
			client.send(JSON.stringify(payload));
		} catch {
			// Ignore websocket write errors; close handlers clean up disconnected sockets.
		}
	};

	const buildProjectsSignature = (payload: RuntimeStateStreamProjectsMessage): string =>
		`${payload.currentProjectId ?? ""}#${buildProjectActivitySignature(payload.projects)}`;

	// Revision alone is not enough: a branch checkout changes the reported git state
	// without bumping the board revision.
	const buildWorkspaceStateSignature = (workspaceState: RuntimeWorkspaceStateResponse): string =>
		`${workspaceState.revision}#${workspaceState.git.currentBranch ?? ""}#${workspaceState.git.defaultBranch ?? ""}#${workspaceState.git.branches.join(",")}`;

	/**
	 * Push the current position of this workspace's watched handoff targets.
	 *
	 * The origin task's browser only subscribes to its own workspace, so a widget that shows a
	 * follow-up in another project cannot learn about it from the workspace-scoped stream. This
	 * is the deliberate exception: a global frame carrying only the tasks a client asked to
	 * watch (`handoff.watchTasks`), emitted from the two places that already know a workspace
	 * changed, and deduped so a checkpoint burst costs one frame.
	 */
	const emitHandoffTaskStatuses = async (
		workspaceId: string,
		workspaceState?: RuntimeWorkspaceStateResponse,
	): Promise<void> => {
		if (runtimeStateClients.size === 0) {
			return;
		}
		const watches = listHandoffTaskWatchesForWorkspace(workspaceId);
		if (watches.length === 0) {
			return;
		}
		try {
			let state = workspaceState;
			if (!state) {
				const workspacePath = deps.workspaceRegistry.getWorkspacePathById(workspaceId);
				if (!workspacePath) {
					return;
				}
				state = await deps.workspaceRegistry.buildWorkspaceStateSnapshot(workspaceId, workspacePath);
			}
			const tasks = resolveHandoffTaskStatuses(
				state,
				workspaceId,
				watches.map((watch) => watch.taskId),
			);
			const signature = buildHandoffTaskStatusSignature(tasks);
			if (lastHandoffStatusSignatureByWorkspaceId.get(workspaceId) === signature) {
				return;
			}
			lastHandoffStatusSignatureByWorkspaceId.set(workspaceId, signature);
			const payload: RuntimeStateStreamHandoffTasksMessage = { type: "handoff_tasks_updated", tasks };
			for (const client of runtimeStateClients) {
				sendRuntimeStateMessage(client, payload);
			}
		} catch {
			// Transient read failures resync on the next change; a dropped frame is recoverable.
		}
	};

	const broadcastRuntimeProjectsUpdated = async (preferredCurrentProjectId: string | null): Promise<void> => {
		if (runtimeStateClients.size === 0) {
			return;
		}
		try {
			const payload = await deps.workspaceRegistry.buildProjectsPayload(preferredCurrentProjectId);
			const message: RuntimeStateStreamProjectsMessage = {
				type: "projects_updated",
				currentProjectId: payload.currentProjectId,
				projects: withRunningTaskCounts(payload.projects, runningTaskTracker.count),
			};
			const signature = buildProjectsSignature(message);
			if (signature === lastProjectsPayloadSignature) {
				return;
			}
			lastProjectsPayloadSignature = signature;
			for (const client of runtimeStateClients) {
				sendRuntimeStateMessage(client, message);
			}
		} catch {
			// Ignore transient project summary failures; next update will resync.
		}
	};

	const broadcastClineMcpAuthStatusesUpdated = (statuses: RuntimeClineMcpServerAuthStatus[]) => {
		if (runtimeStateClients.size === 0) {
			return;
		}
		const payload: RuntimeStateStreamMcpAuthUpdatedMessage = {
			type: "mcp_auth_updated",
			statuses,
		};
		for (const client of runtimeStateClients) {
			sendRuntimeStateMessage(client, payload);
		}
	};

	const bumpClineSessionContextVersion = () => {
		clineSessionContextVersion += 1;
		if (runtimeStateClients.size === 0) {
			return;
		}
		const payload: RuntimeStateStreamClineSessionContextUpdatedMessage = {
			type: "cline_session_context_updated",
			version: clineSessionContextVersion,
		};
		for (const client of runtimeStateClients) {
			sendRuntimeStateMessage(client, payload);
		}
	};

	const flushTaskSessionSummaries = (workspaceId: string) => {
		const pending = pendingTaskSessionSummariesByWorkspaceId.get(workspaceId);
		if (!pending || pending.size === 0) {
			return;
		}
		pendingTaskSessionSummariesByWorkspaceId.delete(workspaceId);
		const summaries = Array.from(pending.values());
		// Session frames are global and workspace-tagged: one socket carries every project, so a
		// stopped turn or a waiting turn guard in a project the user is not looking at still
		// arrives. Chat deltas keep their own workspace-scoped channel — they are the heavy ones.
		if (runtimeStateClients.size > 0) {
			const payload: RuntimeStateStreamTaskSessionsMessage = {
				type: "task_sessions_updated",
				workspaceId,
				summaries,
			};
			for (const client of runtimeStateClients) {
				sendRuntimeStateMessage(client, payload);
			}
		}
		void broadcastRuntimeProjectsUpdated(workspaceId);
		// Session-state changes (running -> review) never touch the board, so the widget's
		// spinner would otherwise wait for a column move that may not come.
		void emitHandoffTaskStatuses(workspaceId);
	};

	const queueTaskSessionSummaryBroadcast = (workspaceId: string, summary: RuntimeTaskSessionSummary) => {
		// Every summary of both owners funnels through here, which makes this the one seam
		// that keeps the sidebar's per-project running count current — and the one seam a
		// runtime feature can use to see a project nobody is streaming.
		runningTaskTracker.note(workspaceId, summary);
		liveSessionSummaries.note(workspaceId, summary);
		for (const listener of taskSessionSummaryListeners) {
			try {
				listener(workspaceId, summary);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				reportRuntimeWarning(`Task session summary listener failed: ${message}`);
			}
		}
		const pending =
			pendingTaskSessionSummariesByWorkspaceId.get(workspaceId) ?? new Map<string, RuntimeTaskSessionSummary>();
		pending.set(summary.taskId, summary);
		pendingTaskSessionSummariesByWorkspaceId.set(workspaceId, pending);
		if (taskSessionBroadcastTimersByWorkspaceId.has(workspaceId)) {
			return;
		}
		const timer = setTimeout(() => {
			taskSessionBroadcastTimersByWorkspaceId.delete(workspaceId);
			flushTaskSessionSummaries(workspaceId);
		}, TASK_SESSION_STREAM_BATCH_MS);
		timer.unref();
		taskSessionBroadcastTimersByWorkspaceId.set(workspaceId, timer);
	};

	const flushTaskChatMessages = (workspaceId: string) => {
		const pendingByTaskId = pendingTaskChatMessagesByWorkspaceId.get(workspaceId);
		if (!pendingByTaskId || pendingByTaskId.size === 0) {
			return;
		}
		pendingTaskChatMessagesByWorkspaceId.delete(workspaceId);
		const runtimeClients = runtimeStateClientsByWorkspaceId.get(workspaceId);
		if (!runtimeClients || runtimeClients.size === 0) {
			return;
		}
		for (const [taskId, messagesById] of pendingByTaskId) {
			for (const message of messagesById.values()) {
				const payload: RuntimeStateStreamTaskChatMessage = {
					type: "task_chat_message",
					workspaceId,
					taskId,
					message,
				};
				for (const client of runtimeClients) {
					sendRuntimeStateMessage(client, payload);
				}
			}
		}
	};

	const broadcastTaskChatMessage = (workspaceId: string, taskId: string, message: ClineTaskMessage) => {
		const runtimeClients = runtimeStateClientsByWorkspaceId.get(workspaceId);
		if (!runtimeClients || runtimeClients.size === 0) {
			return;
		}
		const pendingByTaskId =
			pendingTaskChatMessagesByWorkspaceId.get(workspaceId) ?? new Map<string, Map<string, ClineTaskMessage>>();
		const messagesById = pendingByTaskId.get(taskId) ?? new Map<string, ClineTaskMessage>();
		messagesById.set(message.id, message);
		pendingByTaskId.set(taskId, messagesById);
		pendingTaskChatMessagesByWorkspaceId.set(workspaceId, pendingByTaskId);
		if (taskChatBroadcastTimersByWorkspaceId.has(workspaceId)) {
			return;
		}
		const timer = setTimeout(() => {
			taskChatBroadcastTimersByWorkspaceId.delete(workspaceId);
			flushTaskChatMessages(workspaceId);
		}, TASK_CHAT_STREAM_BATCH_MS);
		timer.unref();
		taskChatBroadcastTimersByWorkspaceId.set(workspaceId, timer);
	};

	const broadcastTaskChatCleared = (workspaceId: string, taskId: string) => {
		// Drop any frames buffered before the clear so they cannot reappear after it.
		pendingTaskChatMessagesByWorkspaceId.get(workspaceId)?.delete(taskId);
		const runtimeClients = runtimeStateClientsByWorkspaceId.get(workspaceId);
		if (!runtimeClients || runtimeClients.size === 0) {
			return;
		}
		const payload: RuntimeStateStreamTaskChatClearedMessage = {
			type: "task_chat_cleared",
			workspaceId,
			taskId,
		};
		for (const client of runtimeClients) {
			sendRuntimeStateMessage(client, payload);
		}
	};

	const disposeTaskSessionSummaryBroadcast = (workspaceId: string) => {
		const timer = taskSessionBroadcastTimersByWorkspaceId.get(workspaceId);
		if (timer) {
			clearTimeout(timer);
		}
		taskSessionBroadcastTimersByWorkspaceId.delete(workspaceId);
		pendingTaskSessionSummariesByWorkspaceId.delete(workspaceId);
	};

	const disposeTaskChatBroadcast = (workspaceId: string) => {
		const timer = taskChatBroadcastTimersByWorkspaceId.get(workspaceId);
		if (timer) {
			clearTimeout(timer);
		}
		taskChatBroadcastTimersByWorkspaceId.delete(workspaceId);
		pendingTaskChatMessagesByWorkspaceId.delete(workspaceId);
	};

	const cleanupRuntimeStateClient = (client: WebSocket) => {
		const workspaceId = runtimeStateWorkspaceIdByClient.get(client);
		if (workspaceId) {
			workspaceMetadataMonitor.disconnectWorkspace(workspaceId);
			const clients = runtimeStateClientsByWorkspaceId.get(workspaceId);
			if (clients) {
				clients.delete(client);
				if (clients.size === 0) {
					runtimeStateClientsByWorkspaceId.delete(workspaceId);
				}
			}
		}
		runtimeStateWorkspaceIdByClient.delete(client);
		runtimeStateClients.delete(client);
	};

	const disposeWorkspace = (workspaceId: string, options?: DisposeRuntimeStateWorkspaceOptions) => {
		const unsubscribeSummary = terminalSummaryUnsubscribeByWorkspaceId.get(workspaceId);
		if (unsubscribeSummary) {
			try {
				unsubscribeSummary();
			} catch {
				// Ignore listener cleanup errors during project removal.
			}
		}
		terminalSummaryUnsubscribeByWorkspaceId.delete(workspaceId);
		const unsubscribeClineSummary = clineSummaryUnsubscribeByWorkspaceId.get(workspaceId);
		if (unsubscribeClineSummary) {
			try {
				unsubscribeClineSummary();
			} catch {
				// Ignore listener cleanup errors during project removal.
			}
		}
		clineSummaryUnsubscribeByWorkspaceId.delete(workspaceId);
		clinePreviousSummaryByWorkspaceId.delete(workspaceId);
		const unsubscribeClineMessage = clineMessageUnsubscribeByWorkspaceId.get(workspaceId);
		if (unsubscribeClineMessage) {
			try {
				unsubscribeClineMessage();
			} catch {
				// Ignore listener cleanup errors during project removal.
			}
		}
		clineMessageUnsubscribeByWorkspaceId.delete(workspaceId);
		disposeTaskSessionSummaryBroadcast(workspaceId);
		disposeTaskChatBroadcast(workspaceId);
		lastWorkspaceStateSignatureByWorkspaceId.delete(workspaceId);
		lastHandoffStatusSignatureByWorkspaceId.delete(workspaceId);
		runningTaskTracker.forget(workspaceId);
		liveSessionSummaries.forget(workspaceId);
		workspaceMetadataMonitor.disposeWorkspace(workspaceId);

		if (!options?.disconnectClients) {
			return;
		}

		const runtimeClients = runtimeStateClientsByWorkspaceId.get(workspaceId);
		if (!runtimeClients || runtimeClients.size === 0) {
			runtimeStateClientsByWorkspaceId.delete(workspaceId);
			return;
		}

		for (const runtimeClient of runtimeClients) {
			if (options.closeClientErrorMessage) {
				sendRuntimeStateMessage(runtimeClient, {
					type: "error",
					message: options.closeClientErrorMessage,
				} satisfies RuntimeStateStreamErrorMessage);
			}
			try {
				runtimeClient.close();
			} catch {
				// Ignore close failures while disposing removed workspace clients.
			}
			cleanupRuntimeStateClient(runtimeClient);
		}
		runtimeStateClientsByWorkspaceId.delete(workspaceId);
	};

	const broadcastRuntimeWorkspaceStateUpdated = async (workspaceId: string, workspacePath: string): Promise<void> => {
		const clients = runtimeStateClientsByWorkspaceId.get(workspaceId);
		if (!clients || clients.size === 0) {
			return;
		}
		try {
			const workspaceState = await deps.workspaceRegistry.buildWorkspaceStateSnapshot(workspaceId, workspacePath);
			// Checkpoint-driven refreshes re-read the whole board even though only the
			// session summaries moved, and those stream on their own channel.
			const signature = buildWorkspaceStateSignature(workspaceState);
			if (lastWorkspaceStateSignatureByWorkspaceId.get(workspaceId) === signature) {
				return;
			}
			lastWorkspaceStateSignatureByWorkspaceId.set(workspaceId, signature);
			const payload: RuntimeStateStreamWorkspaceStateMessage = {
				type: "workspace_state_updated",
				workspaceId,
				workspaceState,
			};
			for (const client of clients) {
				sendRuntimeStateMessage(client, payload);
			}
			await workspaceMetadataMonitor.updateWorkspaceState({
				workspaceId,
				workspacePath,
				board: workspaceState.board,
			});
			// A card reaching Done is a column move, i.e. exactly this broadcast.
			void emitHandoffTaskStatuses(workspaceId, workspaceState);
		} catch {
			// Ignore transient state read failures; next update will resync.
		}
	};

	const broadcastTaskReadyForReview = (workspaceId: string, taskId: string) => {
		const runtimeClients = runtimeStateClientsByWorkspaceId.get(workspaceId);
		if (!runtimeClients || runtimeClients.size === 0) {
			return;
		}
		const payload: RuntimeStateStreamTaskReadyForReviewMessage = {
			type: "task_ready_for_review",
			workspaceId,
			taskId,
			triggeredAt: Date.now(),
		};
		for (const client of runtimeClients) {
			sendRuntimeStateMessage(client, payload);
		}
	};

	runtimeStateWebSocketServer.on("connection", async (client: WebSocket, context: unknown) => {
		client.on("close", () => {
			cleanupRuntimeStateClient(client);
		});
		try {
			const requestedWorkspaceId =
				typeof context === "object" &&
				context !== null &&
				"requestedWorkspaceId" in context &&
				typeof (context as { requestedWorkspaceId?: unknown }).requestedWorkspaceId === "string"
					? (context as { requestedWorkspaceId: string }).requestedWorkspaceId || null
					: null;
			const workspace: ResolvedWorkspaceStreamTarget = await deps.workspaceRegistry.resolveWorkspaceForStream(
				requestedWorkspaceId,
				{
					onRemovedWorkspace: ({ workspaceId, message }) => {
						disposeWorkspace(workspaceId, {
							disconnectClients: true,
							closeClientErrorMessage: message,
						});
					},
				},
			);
			if (client.readyState !== WebSocket.OPEN) {
				cleanupRuntimeStateClient(client);
				return;
			}

			/*
				Connection setup for workspace-scoped runtime streams is intentionally split into two phases.

				We need the initial snapshot to already contain the first workspace metadata payload, but we do not want
				the client to receive a separate "workspace_metadata_updated" event before that snapshot arrives.

				That race can happen if we register the websocket in runtimeStateClientsByWorkspaceId first and then call
				workspaceMetadataMonitor.connectWorkspace(...). connectWorkspace() performs an immediate refresh, and that
				refresh may broadcast "workspace_metadata_updated" to every currently registered workspace client. In that
				old ordering, a newly connected client could observe:

				1. workspace_metadata_updated
				2. snapshot

				which makes the initial load look wrong and forces the UI to process the same logical data twice in the
				opposite order from what readers expect.

				To avoid that, we:

				1. add the socket only to the global runtimeStateClients set so project-wide broadcasts still work
				2. build workspace state and connect the metadata monitor to get the initial metadata snapshot
				3. send the combined "snapshot" message
				4. only then register the socket in runtimeStateClientsByWorkspaceId so future incremental
				   workspace_metadata_updated events can flow normally

				The extra readyState checks and monitor cleanup below are paired with this delayed registration. If the
				socket closes while we are still assembling or sending the initial snapshot, we must disconnect the
				temporary metadata monitor subscription before returning, otherwise we would leave behind subscriber count
				state for a client that never finished the handshake.
			*/
			runtimeStateClients.add(client);
			let monitorWorkspaceId: string | null = null;
			let didConnectWorkspaceMonitor = false;

			try {
				let projectsPayload: {
					currentProjectId: string | null;
					projects: RuntimeStateStreamProjectsMessage["projects"];
				};
				let workspaceState: RuntimeStateStreamSnapshotMessage["workspaceState"];
				let workspaceMetadata: RuntimeStateStreamSnapshotMessage["workspaceMetadata"];
				if (workspace.workspaceId && workspace.workspacePath) {
					monitorWorkspaceId = workspace.workspaceId;
					[projectsPayload, workspaceState] = await Promise.all([
						deps.workspaceRegistry.buildProjectsPayload(workspace.workspaceId),
						deps.workspaceRegistry.buildWorkspaceStateSnapshot(workspace.workspaceId, workspace.workspacePath),
					]);
					workspaceMetadata = await workspaceMetadataMonitor.connectWorkspace({
						workspaceId: workspace.workspaceId,
						workspacePath: workspace.workspacePath,
						board: workspaceState.board,
					});
					didConnectWorkspaceMonitor = true;
				} else {
					projectsPayload = await deps.workspaceRegistry.buildProjectsPayload(null);
					workspaceState = null;
					workspaceMetadata = null;
				}
				// The first snapshot must carry the live counts too; the projects payload is read
				// from disk, so this is where the in-memory tracker is stamped on.
				projectsPayload = {
					...projectsPayload,
					projects: withRunningTaskCounts(projectsPayload.projects, runningTaskTracker.count),
				};
				if (client.readyState !== WebSocket.OPEN) {
					if (monitorWorkspaceId) {
						workspaceMetadataMonitor.disconnectWorkspace(monitorWorkspaceId);
					}
					cleanupRuntimeStateClient(client);
					return;
				}
				const snapshot: RuntimeStateStreamSnapshotMessage = {
					type: "snapshot",
					currentProjectId: projectsPayload.currentProjectId,
					projects: projectsPayload.projects,
					workspaceState,
					workspaceMetadata,
					clineSessionContextVersion,
				};
				sendRuntimeStateMessage(client, snapshot);
				// Record what this (re)connect already sent so the next delta broadcast can
				// skip an identical full payload.
				lastProjectsPayloadSignature = buildProjectsSignature({
					type: "projects_updated",
					currentProjectId: snapshot.currentProjectId,
					projects: snapshot.projects,
				});
				if (snapshot.workspaceState) {
					lastWorkspaceStateSignatureByWorkspaceId.set(
						workspace.workspaceId ?? "",
						buildWorkspaceStateSignature(snapshot.workspaceState),
					);
				}
				if (client.readyState !== WebSocket.OPEN) {
					if (monitorWorkspaceId) {
						workspaceMetadataMonitor.disconnectWorkspace(monitorWorkspaceId);
					}
					cleanupRuntimeStateClient(client);
					return;
				}
				if (monitorWorkspaceId) {
					const workspaceClients =
						runtimeStateClientsByWorkspaceId.get(monitorWorkspaceId) ?? new Set<WebSocket>();
					workspaceClients.add(client);
					runtimeStateClientsByWorkspaceId.set(monitorWorkspaceId, workspaceClients);
					runtimeStateWorkspaceIdByClient.set(client, monitorWorkspaceId);
				}
				// Replay every tracked project's summaries, not only the requested one: one socket
				// carries every project, so a (re)connect must not lose another project's stopped
				// turn or waiting guard. Frames stay workspace-tagged and per-project.
				for (const summariesWorkspaceId of liveSessionSummaries.workspaceIds()) {
					const summaries = liveSessionSummaries.list(summariesWorkspaceId);
					if (summaries.length === 0) {
						continue;
					}
					sendRuntimeStateMessage(client, {
						type: "task_sessions_updated",
						workspaceId: summariesWorkspaceId,
						summaries,
					} satisfies RuntimeStateStreamTaskSessionsMessage);
				}
				if (workspace.removedRequestedWorkspacePath) {
					sendRuntimeStateMessage(client, {
						type: "error",
						message: `Project no longer exists on disk and was removed: ${workspace.removedRequestedWorkspacePath}`,
					} satisfies RuntimeStateStreamErrorMessage);
				}
				if (workspace.didPruneProjects) {
					void broadcastRuntimeProjectsUpdated(workspace.workspaceId);
				}
			} catch (error) {
				if (didConnectWorkspaceMonitor && monitorWorkspaceId) {
					workspaceMetadataMonitor.disconnectWorkspace(monitorWorkspaceId);
				}
				const message = error instanceof Error ? error.message : String(error);
				sendRuntimeStateMessage(client, {
					type: "error",
					message,
				} satisfies RuntimeStateStreamErrorMessage);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			sendRuntimeStateMessage(client, {
				type: "error",
				message,
			} satisfies RuntimeStateStreamErrorMessage);
			client.close();
		}
	});

	return {
		trackTerminalManager: (workspaceId: string, manager: TerminalSessionManager) => {
			if (terminalSummaryUnsubscribeByWorkspaceId.has(workspaceId)) {
				return;
			}
			// Seed from what the manager hydrated: the running count and the replay a connecting
			// client receives both need them, not a delta frame.
			for (const summary of manager.listSummaries()) {
				runningTaskTracker.note(workspaceId, summary);
				liveSessionSummaries.note(workspaceId, summary);
			}
			const unsubscribe = manager.onSummary((summary) => {
				queueTaskSessionSummaryBroadcast(workspaceId, summary);
			});
			terminalSummaryUnsubscribeByWorkspaceId.set(workspaceId, unsubscribe);
		},
		trackClineTaskSessionService: (workspaceId: string, workspacePath: string, service: ClineTaskSessionService) => {
			if (clineSummaryUnsubscribeByWorkspaceId.has(workspaceId)) {
				return;
			}
			const previousSummariesByTaskId = new Map<string, RuntimeTaskSessionSummary>();
			clinePreviousSummaryByWorkspaceId.set(workspaceId, previousSummariesByTaskId);
			for (const summary of service.listSummaries()) {
				previousSummariesByTaskId.set(summary.taskId, summary);
				queueTaskSessionSummaryBroadcast(workspaceId, summary);
			}
			const unsubscribe = service.onSummary((summary) => {
				const previousSummary = previousSummariesByTaskId.get(summary.taskId);
				previousSummariesByTaskId.set(summary.taskId, summary);
				queueTaskSessionSummaryBroadcast(workspaceId, summary);
				const didCheckpointChange =
					previousSummary?.latestTurnCheckpoint?.commit !== summary.latestTurnCheckpoint?.commit ||
					previousSummary?.previousTurnCheckpoint?.commit !== summary.previousTurnCheckpoint?.commit;
				if (didCheckpointChange) {
					void broadcastRuntimeWorkspaceStateUpdated(workspaceId, workspacePath);
				}
				if (
					previousSummary &&
					previousSummary.state !== "awaiting_review" &&
					summary.state === "awaiting_review" &&
					(summary.reviewReason === "hook" ||
						summary.reviewReason === "attention" ||
						summary.reviewReason === "error")
				) {
					broadcastTaskReadyForReview(workspaceId, summary.taskId);
				}
			});
			clineSummaryUnsubscribeByWorkspaceId.set(workspaceId, unsubscribe);
			const unsubscribeMessage = service.onMessage((taskId, message) => {
				broadcastTaskChatMessage(workspaceId, taskId, message);
			});
			clineMessageUnsubscribeByWorkspaceId.set(workspaceId, unsubscribeMessage);
		},
		onTaskSessionSummary: (listener) => {
			taskSessionSummaryListeners.add(listener);
			return () => {
				taskSessionSummaryListeners.delete(listener);
			};
		},
		broadcastTaskChatMessage,
		broadcastTaskChatCleared,
		handleUpgrade: (request, socket, head, context) => {
			runtimeStateWebSocketServer.handleUpgrade(request, socket, head, (ws) => {
				runtimeStateWebSocketServer.emit("connection", ws, context);
			});
		},
		disposeWorkspace,
		broadcastRuntimeWorkspaceStateUpdated,
		broadcastRuntimeProjectsUpdated,
		broadcastClineMcpAuthStatusesUpdated,
		bumpClineSessionContextVersion,
		broadcastTaskReadyForReview,
		close: async () => {
			for (const timer of taskSessionBroadcastTimersByWorkspaceId.values()) {
				clearTimeout(timer);
			}
			taskSessionBroadcastTimersByWorkspaceId.clear();
			pendingTaskSessionSummariesByWorkspaceId.clear();
			for (const timer of taskChatBroadcastTimersByWorkspaceId.values()) {
				clearTimeout(timer);
			}
			taskChatBroadcastTimersByWorkspaceId.clear();
			pendingTaskChatMessagesByWorkspaceId.clear();
			for (const unsubscribe of terminalSummaryUnsubscribeByWorkspaceId.values()) {
				try {
					unsubscribe();
				} catch {
					// Ignore listener cleanup errors during shutdown.
				}
			}
			terminalSummaryUnsubscribeByWorkspaceId.clear();
			for (const unsubscribe of clineSummaryUnsubscribeByWorkspaceId.values()) {
				try {
					unsubscribe();
				} catch {
					// Ignore listener cleanup errors during shutdown.
				}
			}
			clineSummaryUnsubscribeByWorkspaceId.clear();
			clinePreviousSummaryByWorkspaceId.clear();
			for (const unsubscribe of clineMessageUnsubscribeByWorkspaceId.values()) {
				try {
					unsubscribe();
				} catch {
					// Ignore listener cleanup errors during shutdown.
				}
			}
			clineMessageUnsubscribeByWorkspaceId.clear();
			workspaceMetadataMonitor.close();
			for (const client of runtimeStateClients) {
				try {
					client.terminate();
				} catch {
					// Ignore websocket termination errors during shutdown.
				}
			}
			runtimeStateClients.clear();
			runtimeStateClientsByWorkspaceId.clear();
			runtimeStateWorkspaceIdByClient.clear();
			lastWorkspaceStateSignatureByWorkspaceId.clear();
			lastHandoffStatusSignatureByWorkspaceId.clear();
			runningTaskTracker.clear();
			liveSessionSummaries.clear();
			taskSessionSummaryListeners.clear();
			lastProjectsPayloadSignature = null;
			await new Promise<void>((resolveCloseWebSockets) => {
				runtimeStateWebSocketServer.close(() => {
					resolveCloseWebSockets();
				});
			});
		},
	};
}
