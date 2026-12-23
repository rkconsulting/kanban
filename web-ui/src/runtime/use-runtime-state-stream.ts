import { useEffect, useReducer } from "react";

import {
	createInitialRuntimeStateStreamStore,
	resolveProjectIdAfterProjectsUpdate,
	runtimeStateStreamReducer,
} from "@/runtime/runtime-state-stream-reducer";
import type {
	RuntimeClineMcpServerAuthStatus,
	RuntimeProjectSummary,
	RuntimeStateStreamMessage,
	RuntimeStateStreamTaskReadyForReviewMessage,
	RuntimeTaskSessionSummary,
	RuntimeWorkspaceMetadata,
	RuntimeWorkspaceStateResponse,
} from "@/runtime/types";
import { clearTaskChatMessages, ingestTaskChatMessage, resetChatMessageStore } from "@/stores/chat-message-store";
import { ingestHandoffTaskStatuses } from "@/stores/handoff-task-status-store";
import { invalidateCachedTranscript } from "@/stores/transcript-cache-store";

const STREAM_RECONNECT_BASE_DELAY_MS = 500;
const STREAM_RECONNECT_MAX_DELAY_MS = 5_000;

function getRuntimeStreamUrl(workspaceId: string | null): string {
	const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
	const url = new URL(`${protocol}//${window.location.host}/api/runtime/ws`);
	if (workspaceId) {
		url.searchParams.set("workspaceId", workspaceId);
	}
	return url.toString();
}

export interface UseRuntimeStateStreamResult {
	currentProjectId: string | null;
	projects: RuntimeProjectSummary[];
	workspaceState: RuntimeWorkspaceStateResponse | null;
	workspaceMetadata: RuntimeWorkspaceMetadata | null;
	/** Session summaries of every project, keyed by workspace id (see the reducer's field docs). */
	sessionsByWorkspaceId: Record<string, Record<string, RuntimeTaskSessionSummary>>;
	latestTaskReadyForReview: RuntimeStateStreamTaskReadyForReviewMessage | null;
	latestMcpAuthStatuses: RuntimeClineMcpServerAuthStatus[] | null;
	clineSessionContextVersion: number;
	streamError: string | null;
	isRuntimeDisconnected: boolean;
	hasReceivedSnapshot: boolean;
}

export function useRuntimeStateStream(requestedWorkspaceId: string | null): UseRuntimeStateStreamResult {
	const [state, dispatch] = useReducer(
		runtimeStateStreamReducer,
		requestedWorkspaceId,
		createInitialRuntimeStateStreamStore,
	);
	useEffect(() => {
		let cancelled = false;
		let socket: WebSocket | null = null;
		let reconnectTimer: number | null = null;
		let reconnectAttempt = 0;
		let activeWorkspaceId = requestedWorkspaceId;
		let requestedWorkspaceForConnection = requestedWorkspaceId;

		dispatch({ type: "requested_workspace_changed" });
		resetChatMessageStore();

		const cleanupSocket = () => {
			if (socket) {
				socket.onopen = null;
				socket.onmessage = null;
				socket.onerror = null;
				socket.onclose = null;
				socket.close();
				socket = null;
			}
		};

		const scheduleReconnect = () => {
			if (cancelled) {
				return;
			}
			if (reconnectTimer !== null) {
				return;
			}
			const delay = Math.min(STREAM_RECONNECT_MAX_DELAY_MS, STREAM_RECONNECT_BASE_DELAY_MS * 2 ** reconnectAttempt);
			reconnectAttempt += 1;
			reconnectTimer = window.setTimeout(() => {
				connect();
			}, delay);
		};

		const connect = () => {
			if (cancelled) {
				return;
			}
			if (reconnectTimer !== null) {
				window.clearTimeout(reconnectTimer);
				reconnectTimer = null;
			}
			cleanupSocket();
			try {
				socket = new WebSocket(getRuntimeStreamUrl(requestedWorkspaceForConnection));
			} catch (error) {
				dispatch({
					type: "stream_disconnected",
					message: error instanceof Error ? error.message : String(error),
				});
				scheduleReconnect();
				return;
			}
			socket.onopen = () => {
				reconnectAttempt = 0;
				dispatch({ type: "stream_connected" });
			};
			socket.onmessage = (event) => {
				try {
					const payload = JSON.parse(String(event.data)) as RuntimeStateStreamMessage;
					if (payload.type === "snapshot") {
						const previousWorkspaceId = activeWorkspaceId;
						activeWorkspaceId = payload.currentProjectId;
						// Keep the live chat buffers across a same-workspace reconnect. A reconnect does
						// not remount the chat panel, so it never re-loads history — wiping the buffer
						// here would drop the just-sent bubble until a brand-new delta arrived. Only a
						// real workspace change (handled below and on mount) should reset it.
						if (activeWorkspaceId !== previousWorkspaceId) {
							resetChatMessageStore();
						}
						dispatch({ type: "snapshot", payload });
						return;
					}
					if (payload.type === "projects_updated") {
						const previousWorkspaceId = activeWorkspaceId;
						const nextProjectId = resolveProjectIdAfterProjectsUpdate(activeWorkspaceId, payload);
						activeWorkspaceId = nextProjectId;
						dispatch({ type: "projects_updated", payload, nextProjectId });
						if (nextProjectId && nextProjectId !== previousWorkspaceId) {
							requestedWorkspaceForConnection = nextProjectId;
							resetChatMessageStore();
							dispatch({ type: "requested_workspace_changed" });
							connect();
						}
						return;
					}
					if (payload.type === "workspace_state_updated") {
						if (payload.workspaceId !== activeWorkspaceId) {
							return;
						}
						dispatch({ type: "workspace_state_updated", workspaceState: payload.workspaceState });
						return;
					}
					if (payload.type === "workspace_metadata_updated") {
						if (payload.workspaceId !== activeWorkspaceId) {
							return;
						}
						dispatch({ type: "workspace_metadata_updated", workspaceMetadata: payload.workspaceMetadata });
						return;
					}
					if (payload.type === "task_chat_message") {
						if (payload.workspaceId !== activeWorkspaceId) {
							return;
						}
						ingestTaskChatMessage(payload.taskId, payload.message);
						return;
					}
					if (payload.type === "task_chat_cleared") {
						if (payload.workspaceId !== activeWorkspaceId) {
							return;
						}
						clearTaskChatMessages(payload.taskId);
						// The cached transcript describes a conversation the runtime discarded, so it
						// must not be served as a shortcut when the task is selected again.
						invalidateCachedTranscript(payload.workspaceId, payload.taskId);
						return;
					}
					if (payload.type === "task_sessions_updated") {
						// Cross-project by design: one socket carries every project's session frames,
						// so a stopped turn or a waiting turn guard is visible without switching
						// projects. The reducer keys them by workspace and only mirrors the active
						// project into `workspaceState`.
						dispatch({
							type: "task_sessions_updated",
							workspaceId: payload.workspaceId,
							summaries: payload.summaries,
						});
						return;
					}
					if (payload.type === "task_ready_for_review") {
						if (payload.workspaceId !== activeWorkspaceId) {
							return;
						}
						dispatch({ type: "task_ready_for_review", payload });
						return;
					}
					if (payload.type === "handoff_tasks_updated") {
						// Cross-project by design: the origin's browser only subscribes to its own
						// workspace, so these tasks are pushed for the widgets that display them.
						ingestHandoffTaskStatuses(payload.tasks);
						return;
					}
					if (payload.type === "mcp_auth_updated") {
						dispatch({ type: "mcp_auth_updated", payload });
						return;
					}
					if (payload.type === "cline_session_context_updated") {
						dispatch({ type: "cline_session_context_updated", payload });
						return;
					}
					if (payload.type === "error") {
						dispatch({ type: "stream_error", message: payload.message });
					}
				} catch {
					// Ignore malformed stream messages.
				}
			};
			socket.onclose = () => {
				if (cancelled) {
					return;
				}
				dispatch({ type: "stream_disconnected", message: "Runtime stream disconnected." });
				scheduleReconnect();
			};
			socket.onerror = () => {
				if (cancelled) {
					return;
				}
				dispatch({ type: "stream_disconnected", message: "Runtime stream connection failed." });
			};
		};

		connect();

		return () => {
			cancelled = true;
			if (reconnectTimer != null) {
				window.clearTimeout(reconnectTimer);
			}
			cleanupSocket();
		};
	}, [requestedWorkspaceId]);

	return {
		currentProjectId: state.currentProjectId,
		projects: state.projects,
		workspaceState: state.workspaceState,
		workspaceMetadata: state.workspaceMetadata,
		sessionsByWorkspaceId: state.sessionsByWorkspaceId,
		latestTaskReadyForReview: state.latestTaskReadyForReview,
		latestMcpAuthStatuses: state.latestMcpAuthStatuses,
		clineSessionContextVersion: state.clineSessionContextVersion,
		streamError: state.streamError,
		isRuntimeDisconnected: state.isRuntimeDisconnected,
		hasReceivedSnapshot: state.hasReceivedSnapshot,
	};
}
