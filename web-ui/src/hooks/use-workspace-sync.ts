// Applies the runtime's workspace snapshots into the per-project state store.
//
// The hook owns the reconciliation, not the state: the store keeps one entry per project, so a
// switch back to a project that is already loaded is a re-render from memory. The runtime stays the
// source of truth — a snapshot from another revision is the only thing that re-hydrates a board, and
// a project whose entry the store already holds is never asked for its state again.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { notifyError } from "@/components/app-toaster";
import type { RuntimeTaskSessionSummary, RuntimeWorkspaceStateResponse } from "@/runtime/types";
import { fetchWorkspaceState } from "@/runtime/workspace-state-query";
import { EMPTY_PROJECT_SESSIONS, mergeProjectSessions } from "@/stores/project-state-entry";
import {
	activateProjectState,
	applyProjectWorkspaceState,
	hasHydratedProjectState,
	type ProjectStateEntry,
	setProjectStateRevision,
	useProjectStateEntry,
	useProjectStateHydrationNonce,
} from "@/stores/project-state-store";
import { invalidateProjectTranscripts } from "@/stores/transcript-cache-store";

interface UseWorkspaceSyncInput {
	/** The project on screen. A cached project is rendered the moment it is requested. */
	activeProjectId: string | null;
	/** The project the runtime stream currently describes; snapshots are reconciled against it. */
	currentProjectId: string | null;
	streamedWorkspaceState: RuntimeWorkspaceStateResponse | null;
	/** Session summaries of every project the runtime tracks (the cross-project frames). */
	sessionsByWorkspaceId: Record<string, Record<string, RuntimeTaskSessionSummary>>;
	hasReceivedSnapshot: boolean;
	isDocumentVisible: boolean;
}

interface UseWorkspaceSyncResult {
	/** The cached state of the project on screen; `null` until the first hydrate lands. */
	projectState: ProjectStateEntry | null;
	/** That project's session summaries, with the runtime's live frames merged in. */
	sessions: Record<string, RuntimeTaskSessionSummary>;
	/** Bumps whenever a board was hydrated, so persistence can skip echoing it straight back. */
	workspaceHydrationNonce: number;
	isWorkspaceStateRefreshing: boolean;
	/** The project on screen has never been hydrated — the only reason to show a loading surface. */
	isProjectStatePending: boolean;
	refreshWorkspaceState: () => Promise<void>;
	resetWorkspaceSyncState: () => void;
	setWorkspaceRevision: (revision: number) => void;
}

export function useWorkspaceSync({
	activeProjectId,
	currentProjectId,
	streamedWorkspaceState,
	sessionsByWorkspaceId,
	hasReceivedSnapshot,
	isDocumentVisible,
}: UseWorkspaceSyncInput): UseWorkspaceSyncResult {
	const projectState = useProjectStateEntry(activeProjectId);
	const workspaceHydrationNonce = useProjectStateHydrationNonce();
	const [isWorkspaceStateRefreshing, setIsWorkspaceStateRefreshing] = useState(false);
	const workspaceRefreshRequestIdRef = useRef(0);
	const currentProjectIdRef = useRef<string | null>(currentProjectId);
	currentProjectIdRef.current = currentProjectId;

	// Pin the project on screen, so the LRU can never evict the board being looked at.
	useEffect(() => {
		activateProjectState(activeProjectId);
	}, [activeProjectId]);

	/*
		A project switch hands that project's cached transcripts back. They are the bulk of the
		transcript cache, and unlike a board they are one re-read away — keeping every project's
		transcripts alive would grow the client's memory with the number of projects visited.
	*/
	const previousTranscriptProjectIdRef = useRef<string | null>(null);
	useEffect(() => {
		const previousProjectId = previousTranscriptProjectIdRef.current;
		previousTranscriptProjectIdRef.current = activeProjectId;
		if (previousProjectId && previousProjectId !== activeProjectId) {
			invalidateProjectTranscripts(previousProjectId);
		}
	}, [activeProjectId]);

	/*
		The snapshot is reconciled into the project the *runtime* describes, never into the project on
		screen: during a cached switch the two differ for a moment, and attributing one project's
		board to the other is the one mistake this store cannot recover from.
	*/
	useEffect(() => {
		if (!currentProjectId || !streamedWorkspaceState) {
			return;
		}
		applyProjectWorkspaceState(currentProjectId, streamedWorkspaceState);
	}, [currentProjectId, streamedWorkspaceState]);

	/*
		The runtime's live session frames are merged in at read time rather than written back into the
		entry. They already arrive per project (`sessionsByWorkspaceId`), so a return to a cached
		project shows its live turns without a store write — and without the second App render a write
		per frame would cost. Newest summary wins, so a local optimistic one is never clobbered.
	*/
	const liveSessions = activeProjectId ? sessionsByWorkspaceId[activeProjectId] : undefined;
	const sessions = useMemo(() => {
		const storedSessions = projectState?.sessions ?? EMPTY_PROJECT_SESSIONS;
		if (!liveSessions) {
			return storedSessions;
		}
		return mergeProjectSessions(storedSessions, liveSessions);
	}, [liveSessions, projectState?.sessions]);

	const refreshWorkspaceState = useCallback(async () => {
		const requestedProjectId = currentProjectIdRef.current;
		if (!requestedProjectId) {
			return;
		}
		const requestId = workspaceRefreshRequestIdRef.current + 1;
		workspaceRefreshRequestIdRef.current = requestId;
		setIsWorkspaceStateRefreshing(true);
		const isStillCurrent = () =>
			workspaceRefreshRequestIdRef.current === requestId && currentProjectIdRef.current === requestedProjectId;
		try {
			const refreshed = await fetchWorkspaceState(requestedProjectId);
			if (!isStillCurrent()) {
				return;
			}
			applyProjectWorkspaceState(requestedProjectId, refreshed);
		} catch (error) {
			if (!isStillCurrent()) {
				return;
			}
			notifyError(error instanceof Error ? error.message : String(error));
		} finally {
			if (workspaceRefreshRequestIdRef.current === requestId) {
				setIsWorkspaceStateRefreshing(false);
			}
		}
	}, []);

	/*
		Hydrate once. A project the store already holds is reconciled by revision through the stream
		itself, so returning to it must never cost a `workspace.getState` round trip.
	*/
	useEffect(() => {
		if (!hasReceivedSnapshot || !isDocumentVisible || !currentProjectId) {
			return;
		}
		if (hasHydratedProjectState(currentProjectId)) {
			return;
		}
		void refreshWorkspaceState();
	}, [currentProjectId, hasReceivedSnapshot, isDocumentVisible, refreshWorkspaceState]);

	/** Aborts any in-flight refresh; the store keeps every project's state across a switch. */
	const resetWorkspaceSyncState = useCallback(() => {
		workspaceRefreshRequestIdRef.current += 1;
		setIsWorkspaceStateRefreshing(false);
	}, []);

	const setWorkspaceRevision = useCallback((revision: number) => {
		setProjectStateRevision(currentProjectIdRef.current, revision);
	}, []);

	return {
		projectState,
		sessions,
		workspaceHydrationNonce,
		isWorkspaceStateRefreshing,
		isProjectStatePending: activeProjectId !== null && projectState?.hydrated !== true,
		refreshWorkspaceState,
		resetWorkspaceSyncState,
		setWorkspaceRevision,
	};
}
