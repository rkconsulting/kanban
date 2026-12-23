// Reducer for the runtime state stream.
// Owns project, workspace, metadata, and task session state. Chat messages are
// intentionally not stored here: they are handled by the chat message store so
// streamed deltas do not re-render the whole App.
import type {
	RuntimeClineMcpServerAuthStatus,
	RuntimeProjectSummary,
	RuntimeStateStreamClineSessionContextUpdatedMessage,
	RuntimeStateStreamMcpAuthUpdatedMessage,
	RuntimeStateStreamProjectsMessage,
	RuntimeStateStreamSnapshotMessage,
	RuntimeStateStreamTaskReadyForReviewMessage,
	RuntimeTaskSessionSummary,
	RuntimeWorkspaceMetadata,
	RuntimeWorkspaceStateResponse,
} from "@/runtime/types";

export interface RuntimeStateStreamStore {
	currentProjectId: string | null;
	projects: RuntimeProjectSummary[];
	workspaceState: RuntimeWorkspaceStateResponse | null;
	workspaceMetadata: RuntimeWorkspaceMetadata | null;
	/**
	 * Session summaries of **every** project the runtime tracks, keyed by workspace id.
	 *
	 * The socket carries every project's session frames (they are tiny and workspace-tagged), so a
	 * stopped turn or a waiting turn guard in a project nobody has open is still visible. This map
	 * is deliberately not cleared when the requested workspace changes: keeping another project's
	 * state across a switch is the point — `workspaceState.sessions` stays the open project's copy.
	 */
	sessionsByWorkspaceId: Record<string, Record<string, RuntimeTaskSessionSummary>>;
	latestTaskReadyForReview: RuntimeStateStreamTaskReadyForReviewMessage | null;
	latestMcpAuthStatuses: RuntimeClineMcpServerAuthStatus[] | null;
	clineSessionContextVersion: number;
	streamError: string | null;
	isRuntimeDisconnected: boolean;
	hasReceivedSnapshot: boolean;
}

export type RuntimeStateStreamAction =
	| { type: "requested_workspace_changed" }
	| { type: "stream_connected" }
	| { type: "snapshot"; payload: RuntimeStateStreamSnapshotMessage }
	| {
			type: "projects_updated";
			payload: RuntimeStateStreamProjectsMessage;
			nextProjectId: string | null;
	  }
	| { type: "workspace_metadata_updated"; workspaceMetadata: RuntimeWorkspaceMetadata }
	| { type: "task_ready_for_review"; payload: RuntimeStateStreamTaskReadyForReviewMessage }
	| { type: "mcp_auth_updated"; payload: RuntimeStateStreamMcpAuthUpdatedMessage }
	| { type: "cline_session_context_updated"; payload: RuntimeStateStreamClineSessionContextUpdatedMessage }
	| { type: "workspace_state_updated"; workspaceState: RuntimeWorkspaceStateResponse }
	| { type: "task_sessions_updated"; workspaceId: string; summaries: RuntimeTaskSessionSummary[] }
	| { type: "stream_error"; message: string }
	| { type: "stream_disconnected"; message: string };

function mergeTaskSessionSummaries(
	currentSessions: Record<string, RuntimeTaskSessionSummary>,
	summaries: RuntimeTaskSessionSummary[],
): Record<string, RuntimeTaskSessionSummary> {
	if (summaries.length === 0) {
		return currentSessions;
	}
	const nextSessions = { ...currentSessions };
	for (const summary of summaries) {
		const existing = nextSessions[summary.taskId];
		if (!existing || existing.updatedAt <= summary.updatedAt) {
			nextSessions[summary.taskId] = summary;
		}
	}
	return nextSessions;
}

/**
 * Merge a frame into one project's slice, keeping every other project's slice identical.
 *
 * Structural sharing matters here: the slices feed per-project selectors (the attention list), and
 * recreating untouched projects on a frame from one of them would re-render all of them.
 */
function mergeSessionsIntoWorkspace(
	currentByWorkspaceId: Record<string, Record<string, RuntimeTaskSessionSummary>>,
	workspaceId: string,
	summaries: RuntimeTaskSessionSummary[],
): Record<string, Record<string, RuntimeTaskSessionSummary>> {
	const currentForWorkspace = currentByWorkspaceId[workspaceId] ?? {};
	const mergedForWorkspace = mergeTaskSessionSummaries(currentForWorkspace, summaries);
	if (mergedForWorkspace === currentForWorkspace) {
		return currentByWorkspaceId;
	}
	return { ...currentByWorkspaceId, [workspaceId]: mergedForWorkspace };
}

export function resolveProjectIdAfterProjectsUpdate(
	currentProjectId: string | null,
	payload: RuntimeStateStreamProjectsMessage,
): string | null {
	if (currentProjectId && payload.projects.some((project) => project.id === currentProjectId)) {
		return currentProjectId;
	}
	return payload.currentProjectId;
}

export function createInitialRuntimeStateStreamStore(requestedWorkspaceId: string | null): RuntimeStateStreamStore {
	return {
		currentProjectId: requestedWorkspaceId,
		projects: [],
		workspaceState: null,
		workspaceMetadata: null,
		sessionsByWorkspaceId: {},
		latestTaskReadyForReview: null,
		latestMcpAuthStatuses: null,
		clineSessionContextVersion: 0,
		streamError: null,
		isRuntimeDisconnected: false,
		hasReceivedSnapshot: false,
	};
}

export function runtimeStateStreamReducer(
	state: RuntimeStateStreamStore,
	action: RuntimeStateStreamAction,
): RuntimeStateStreamStore {
	if (action.type === "requested_workspace_changed") {
		return {
			...state,
			workspaceState: null,
			workspaceMetadata: null,
			streamError: null,
			isRuntimeDisconnected: false,
			hasReceivedSnapshot: false,
			latestMcpAuthStatuses: state.latestMcpAuthStatuses,
			clineSessionContextVersion: state.clineSessionContextVersion,
		};
	}
	if (action.type === "stream_connected") {
		return {
			...state,
			streamError: null,
			isRuntimeDisconnected: false,
		};
	}
	if (action.type === "snapshot") {
		const nextWorkspaceState = action.payload.workspaceState
			? {
					...action.payload.workspaceState,
					sessions: mergeTaskSessionSummaries(
						state.workspaceState?.sessions ?? {},
						Object.values(action.payload.workspaceState.sessions ?? {}),
					),
				}
			: null;
		// The snapshot's sessions are the open project's; they belong in its slice too, so the
		// per-project map is complete before any delta arrives.
		const sessionsByWorkspaceId =
			action.payload.currentProjectId && nextWorkspaceState
				? mergeSessionsIntoWorkspace(
						state.sessionsByWorkspaceId,
						action.payload.currentProjectId,
						Object.values(nextWorkspaceState.sessions ?? {}),
					)
				: state.sessionsByWorkspaceId;
		return {
			currentProjectId: action.payload.currentProjectId,
			projects: action.payload.projects,
			workspaceState: nextWorkspaceState,
			workspaceMetadata: action.payload.workspaceMetadata,
			sessionsByWorkspaceId,
			latestTaskReadyForReview: state.latestTaskReadyForReview,
			latestMcpAuthStatuses: state.latestMcpAuthStatuses,
			clineSessionContextVersion: action.payload.clineSessionContextVersion,
			streamError: null,
			isRuntimeDisconnected: false,
			hasReceivedSnapshot: true,
		};
	}
	if (action.type === "projects_updated") {
		const didProjectChange = action.nextProjectId !== state.currentProjectId;
		return {
			...state,
			currentProjectId: action.nextProjectId,
			projects: action.payload.projects,
			workspaceState: didProjectChange ? null : state.workspaceState,
			workspaceMetadata: didProjectChange ? null : state.workspaceMetadata,
			latestTaskReadyForReview: didProjectChange ? null : state.latestTaskReadyForReview,
			hasReceivedSnapshot: true,
		};
	}
	if (action.type === "workspace_metadata_updated") {
		return {
			...state,
			workspaceMetadata: action.workspaceMetadata,
		};
	}
	if (action.type === "task_ready_for_review") {
		return {
			...state,
			latestTaskReadyForReview: action.payload,
		};
	}
	if (action.type === "mcp_auth_updated") {
		return {
			...state,
			latestMcpAuthStatuses: action.payload.statuses,
		};
	}
	if (action.type === "cline_session_context_updated") {
		return {
			...state,
			clineSessionContextVersion: action.payload.version,
		};
	}
	if (action.type === "workspace_state_updated") {
		const mergedWorkspaceState = {
			...action.workspaceState,
			sessions: mergeTaskSessionSummaries(
				state.workspaceState?.sessions ?? {},
				Object.values(action.workspaceState.sessions ?? {}),
			),
		};
		return {
			...state,
			workspaceState: mergedWorkspaceState,
			sessionsByWorkspaceId: state.currentProjectId
				? mergeSessionsIntoWorkspace(
						state.sessionsByWorkspaceId,
						state.currentProjectId,
						Object.values(mergedWorkspaceState.sessions ?? {}),
					)
				: state.sessionsByWorkspaceId,
		};
	}
	if (action.type === "task_sessions_updated") {
		// Every project's slice is recorded; `workspaceState.sessions` only mirrors the open one,
		// because that is what the board and the detail view read. A frame for a project nobody
		// has open therefore changes nothing in the visible board — it just makes that project's
		// state available (the cross-project attention list).
		const sessionsByWorkspaceId = mergeSessionsIntoWorkspace(
			state.sessionsByWorkspaceId,
			action.workspaceId,
			action.summaries,
		);
		const isActiveWorkspace = action.workspaceId === state.currentProjectId;
		if (!isActiveWorkspace || !state.workspaceState) {
			return sessionsByWorkspaceId === state.sessionsByWorkspaceId ? state : { ...state, sessionsByWorkspaceId };
		}
		return {
			...state,
			sessionsByWorkspaceId,
			workspaceState: {
				...state.workspaceState,
				sessions: mergeTaskSessionSummaries(state.workspaceState.sessions, action.summaries),
			},
		};
	}
	if (action.type === "stream_error") {
		return {
			...state,
			streamError: action.message,
			isRuntimeDisconnected: false,
		};
	}
	if (action.type === "stream_disconnected") {
		return {
			...state,
			streamError: action.message,
			isRuntimeDisconnected: true,
		};
	}
	return state;
}
