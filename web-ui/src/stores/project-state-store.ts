// One client-side state entry per project: board, session summaries, revision, git info and path.
//
// A project switch used to replace the single board and re-read everything, so every return to a
// previously opened project paid the whole hydration again. This store keeps the state per project
// and never merges projects together: switching back is a re-render from memory, and the runtime's
// revision is the only thing that can invalidate it.
//
// The cache is client-only. The runtime stays the source of truth — the entry's revision is
// reconciled against every snapshot the stream delivers (see `project-state-entry.ts` for the pure
// rules), and only a different revision re-hydrates the board. Entries are immutable snapshots (a new
// object per change), so a board handed to a caller must be treated as read-only: copy before mutating.
import { useCallback, useSyncExternalStore } from "react";

import { createInitialBoardData } from "@/data/board-data";
import type { RuntimeTaskSessionSummary, RuntimeWorkspaceStateResponse } from "@/runtime/types";
import { LocalStorageKey, readLocalStorageItem, writeLocalStorageItem } from "@/storage/local-storage-store";
import {
	type ProjectStateApplyOutcome,
	type ProjectStateEntry,
	resolveProjectStateSnapshot,
} from "@/stores/project-state-entry";
import type { BoardData } from "@/types";

export type { ProjectStateApplyOutcome, ProjectStateEntry } from "@/stores/project-state-entry";
export { EMPTY_PROJECT_SESSIONS } from "@/stores/project-state-entry";

/** How many projects are remembered; the project on screen is never evicted. */
export const DEFAULT_PROJECT_STATE_CACHE_LIMIT = 5;
export const MIN_PROJECT_STATE_CACHE_LIMIT = 1;
export const MAX_PROJECT_STATE_CACHE_LIMIT = 20;

export type ProjectBoardUpdate = BoardData | ((currentBoard: BoardData) => BoardData);
export type ProjectSessionsUpdate =
	| Record<string, RuntimeTaskSessionSummary>
	| ((currentSessions: Record<string, RuntimeTaskSessionSummary>) => Record<string, RuntimeTaskSessionSummary>);

const entries = new Map<string, ProjectStateEntry>();
const listeners = new Set<() => void>();
let activeProjectId: string | null = null;
let hydrationNonce = 0;
let usageClock = 0;

function normalizeProjectId(projectId: string | null | undefined): string | null {
	const normalized = projectId?.trim() ?? "";
	return normalized.length > 0 ? normalized : null;
}

function nextUsageStamp(): number {
	usageClock += 1;
	return usageClock;
}

function emit(): void {
	for (const listener of listeners) {
		listener();
	}
}

export function subscribeToProjectState(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function getProjectState(projectId: string | null | undefined): ProjectStateEntry | null {
	const normalizedProjectId = normalizeProjectId(projectId);
	if (!normalizedProjectId) {
		return null;
	}
	return entries.get(normalizedProjectId) ?? null;
}

export function hasHydratedProjectState(projectId: string | null | undefined): boolean {
	return getProjectState(projectId)?.hydrated === true;
}

export function getProjectStateHydrationNonce(): number {
	return hydrationNonce;
}

export function readProjectStateCacheLimit(): number {
	const stored = readLocalStorageItem(LocalStorageKey.ProjectStateCacheLimit);
	const parsed = stored === null ? Number.NaN : Number.parseInt(stored, 10);
	if (!Number.isFinite(parsed)) {
		return DEFAULT_PROJECT_STATE_CACHE_LIMIT;
	}
	return Math.min(MAX_PROJECT_STATE_CACHE_LIMIT, Math.max(MIN_PROJECT_STATE_CACHE_LIMIT, parsed));
}

/**
 * Drop the least recently used projects until the cache fits its limit again.
 * The project on screen is pinned: evicting the board the user is looking at is the one eviction
 * that costs a re-read, so it survives even when the cache is over its limit.
 */
function evictLeastRecentlyUsedProjects(): boolean {
	const limit = readProjectStateCacheLimit();
	if (entries.size <= limit) {
		return false;
	}
	const candidates = [...entries.values()]
		.filter((entry) => entry.projectId !== activeProjectId)
		.sort((left, right) => left.lastUsedAt - right.lastUsedAt);
	let evicted = false;
	for (const candidate of candidates) {
		if (entries.size <= limit) {
			break;
		}
		entries.delete(candidate.projectId);
		evicted = true;
	}
	return evicted;
}

export function setProjectStateCacheLimit(limit: number): void {
	const normalizedLimit = Math.min(
		MAX_PROJECT_STATE_CACHE_LIMIT,
		Math.max(MIN_PROJECT_STATE_CACHE_LIMIT, Math.round(limit)),
	);
	writeLocalStorageItem(LocalStorageKey.ProjectStateCacheLimit, String(normalizedLimit));
	if (evictLeastRecentlyUsedProjects()) {
		emit();
	}
}

/**
 * Mark the project on screen: it pins the entry against eviction and becomes the most recently
 * used one. Idempotent — activating the already active project changes nothing.
 */
export function activateProjectState(projectId: string | null | undefined): void {
	const normalizedProjectId = normalizeProjectId(projectId);
	if (activeProjectId === normalizedProjectId) {
		return;
	}
	activeProjectId = normalizedProjectId;
	const entry = normalizedProjectId ? entries.get(normalizedProjectId) : null;
	if (entry) {
		entries.set(entry.projectId, { ...entry, lastUsedAt: nextUsageStamp() });
	}
	evictLeastRecentlyUsedProjects();
	emit();
}

/**
 * Reconcile a runtime snapshot into one project's entry (see `resolveProjectStateSnapshot`).
 * Returns what it did, so callers can tell a wasted round trip from a re-hydration.
 */
export function applyProjectWorkspaceState(
	projectId: string,
	state: RuntimeWorkspaceStateResponse,
): ProjectStateApplyOutcome {
	const normalizedProjectId = normalizeProjectId(projectId);
	if (!normalizedProjectId) {
		return "unchanged";
	}
	const existing = entries.get(normalizedProjectId) ?? null;
	const resolution = resolveProjectStateSnapshot(existing, state);
	if (resolution.outcome === "stale" || resolution.outcome === "unchanged") {
		return resolution.outcome;
	}
	if (resolution.outcome === "hydrated") {
		hydrationNonce += 1;
	}
	entries.set(normalizedProjectId, {
		projectId: normalizedProjectId,
		board: resolution.board,
		sessions: resolution.sessions,
		revision: resolution.revision,
		git: resolution.git,
		path: resolution.path,
		hydrated: true,
		lastUsedAt: existing?.lastUsedAt ?? nextUsageStamp(),
	});
	evictLeastRecentlyUsedProjects();
	emit();
	return resolution.outcome;
}

function writeProjectEntry(
	projectId: string,
	existing: ProjectStateEntry | null,
	patch: Partial<Pick<ProjectStateEntry, "board" | "sessions">>,
): void {
	entries.set(projectId, {
		projectId,
		board: patch.board ?? existing?.board ?? createInitialBoardData(),
		sessions: patch.sessions ?? existing?.sessions ?? {},
		revision: existing?.revision ?? null,
		git: existing?.git ?? null,
		path: existing?.path ?? null,
		hydrated: existing?.hydrated ?? false,
		lastUsedAt: existing?.lastUsedAt ?? nextUsageStamp(),
	});
	evictLeastRecentlyUsedProjects();
	emit();
}

export function updateProjectBoard(projectId: string | null | undefined, update: ProjectBoardUpdate): void {
	const normalizedProjectId = normalizeProjectId(projectId);
	if (!normalizedProjectId) {
		return;
	}
	const existing = entries.get(normalizedProjectId) ?? null;
	const currentBoard = existing?.board ?? createInitialBoardData();
	const nextBoard = typeof update === "function" ? update(currentBoard) : update;
	if (existing && nextBoard === existing.board) {
		return;
	}
	writeProjectEntry(normalizedProjectId, existing, { board: nextBoard });
}

export function updateProjectSessions(projectId: string | null | undefined, update: ProjectSessionsUpdate): void {
	const normalizedProjectId = normalizeProjectId(projectId);
	if (!normalizedProjectId) {
		return;
	}
	const existing = entries.get(normalizedProjectId) ?? null;
	const currentSessions = existing?.sessions ?? {};
	const nextSessions = typeof update === "function" ? update(currentSessions) : update;
	if (existing && nextSessions === existing.sessions) {
		return;
	}
	writeProjectEntry(normalizedProjectId, existing, { sessions: nextSessions });
}

/** Record the revision a save produced, so the next snapshot of that project is a no-op. */
export function setProjectStateRevision(projectId: string | null | undefined, revision: number | null): void {
	const normalizedProjectId = normalizeProjectId(projectId);
	const entry = normalizedProjectId ? entries.get(normalizedProjectId) : null;
	if (!entry || entry.revision === revision) {
		return;
	}
	entries.set(entry.projectId, { ...entry, revision });
	emit();
}

/** A removed project's cached board must not come back if the project is registered again. */
export function deleteProjectState(projectId: string | null | undefined): void {
	const normalizedProjectId = normalizeProjectId(projectId);
	if (!normalizedProjectId || !entries.delete(normalizedProjectId)) {
		return;
	}
	if (activeProjectId === normalizedProjectId) {
		activeProjectId = null;
	}
	emit();
}

export function resetProjectStateStore(): void {
	const hadEntries = entries.size > 0;
	entries.clear();
	activeProjectId = null;
	if (hadEntries) {
		emit();
	}
}

export function useProjectStateEntry(projectId: string | null | undefined): ProjectStateEntry | null {
	const normalizedProjectId = normalizeProjectId(projectId) ?? "";
	const getSnapshot = useCallback(() => getProjectState(normalizedProjectId), [normalizedProjectId]);
	return useSyncExternalStore(subscribeToProjectState, getSnapshot, getSnapshot);
}

export function useHasHydratedProjectState(projectId: string | null | undefined): boolean {
	return useProjectStateEntry(projectId)?.hydrated === true;
}

export function useProjectStateHydrationNonce(): number {
	return useSyncExternalStore(subscribeToProjectState, getProjectStateHydrationNonce, getProjectStateHydrationNonce);
}
