// The shape of one project's cached client state, and the pure rules that decide what an incoming
// runtime snapshot means for it. Kept apart from the store so the reconciliation is testable without
// a module-level cache: the store owns the entries, the clock and the listeners; this file owns the
// answer.
import { createInitialBoardData } from "@/data/board-data";
import { selectNewestTaskSessionSummary } from "@/hooks/home-sidebar-agent-panel-session-summary";
import type {
	RuntimeGitRepositoryInfo,
	RuntimeTaskSessionSummary,
	RuntimeWorkspaceStateResponse,
} from "@/runtime/types";
import { normalizeBoardData } from "@/state/board-state";
import type { BoardData } from "@/types";

/**
 * One shared empty map for "no project on screen". A fresh `{}` per render would give
 * `useSyncExternalStore` a new snapshot every time and re-render forever.
 */
export const EMPTY_PROJECT_SESSIONS: Record<string, RuntimeTaskSessionSummary> = {};

export interface ProjectStateEntry {
	readonly projectId: string;
	readonly board: BoardData;
	readonly sessions: Record<string, RuntimeTaskSessionSummary>;
	/** The runtime revision this entry was reconciled against; `null` until it is known. */
	readonly revision: number | null;
	readonly git: RuntimeGitRepositoryInfo | null;
	readonly path: string | null;
	/** True once the runtime's state (or a full re-hydration) has landed for this project. */
	readonly hydrated: boolean;
	/** Access stamp for the LRU: monotonically increasing, never a wall clock. */
	readonly lastUsedAt: number;
}

/**
 * What a snapshot means for an entry.
 * - `stale` — older than the entry's revision; ignore it outright.
 * - `hydrated` — the revision moved (or there was nothing yet): the board is replaced.
 * - `reconciled` — same revision, but sessions/git/path moved.
 * - `unchanged` — nothing moved; the caller keeps the entry object it already has.
 */
export type ProjectStateApplyOutcome = "stale" | "hydrated" | "reconciled" | "unchanged";

export interface ProjectStateSnapshotResolution {
	outcome: ProjectStateApplyOutcome;
	board: BoardData;
	sessions: Record<string, RuntimeTaskSessionSummary>;
	revision: number;
	git: RuntimeGitRepositoryInfo;
	path: string;
}

export function areGitInfosEqual(
	left: RuntimeGitRepositoryInfo | null,
	right: RuntimeGitRepositoryInfo | null,
): boolean {
	if (left === right) {
		return true;
	}
	if (!left || !right) {
		return false;
	}
	if (left.currentBranch !== right.currentBranch || left.defaultBranch !== right.defaultBranch) {
		return false;
	}
	if (left.branches.length !== right.branches.length) {
		return false;
	}
	return left.branches.every((branch, index) => branch === right.branches[index]);
}

/** Merge session summaries newest-wins, returning the input object when nothing changed. */
export function mergeProjectSessions(
	currentSessions: Record<string, RuntimeTaskSessionSummary>,
	incomingSessions: Record<string, RuntimeTaskSessionSummary>,
): Record<string, RuntimeTaskSessionSummary> {
	let mergedSessions: Record<string, RuntimeTaskSessionSummary> | null = null;
	for (const [taskId, incoming] of Object.entries(incomingSessions)) {
		const current = (mergedSessions ?? currentSessions)[taskId];
		const newest = selectNewestTaskSessionSummary(current ?? null, incoming);
		if (!newest || newest === current) {
			continue;
		}
		mergedSessions ??= { ...currentSessions };
		mergedSessions[taskId] = newest;
	}
	return mergedSessions ?? currentSessions;
}

/**
 * Decide what `state` does to `existing`.
 *
 * The revision is the only thing that can invalidate a cached board: a lower one is ignored (a late
 * frame must never rewind the board), a different one re-hydrates it, and an equal one only refreshes
 * sessions and git info — which is what makes returning to a loaded project free.
 */
export function resolveProjectStateSnapshot(
	existing: ProjectStateEntry | null,
	state: RuntimeWorkspaceStateResponse,
): ProjectStateSnapshotResolution {
	if (existing?.hydrated && existing.revision !== null && state.revision < existing.revision) {
		return {
			outcome: "stale",
			board: existing.board,
			sessions: existing.sessions,
			revision: existing.revision,
			git: existing.git ?? state.git,
			path: existing.path ?? state.repoPath,
		};
	}
	const shouldHydrateBoard = !existing?.hydrated || existing.revision !== state.revision;
	const sessions = mergeProjectSessions(existing?.sessions ?? {}, state.sessions ?? {});
	const gitUnchanged = areGitInfosEqual(existing?.git ?? null, state.git);
	const pathUnchanged = (existing?.path ?? null) === state.repoPath;
	const outcome: ProjectStateApplyOutcome =
		existing && !shouldHydrateBoard && gitUnchanged && pathUnchanged && sessions === existing.sessions
			? "unchanged"
			: shouldHydrateBoard
				? "hydrated"
				: "reconciled";
	return {
		outcome,
		board: shouldHydrateBoard
			? (normalizeBoardData(state.board) ?? createInitialBoardData())
			: (existing?.board ?? createInitialBoardData()),
		sessions,
		revision: state.revision,
		git: state.git,
		path: state.repoPath,
	};
}
