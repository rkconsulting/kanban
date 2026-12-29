// Git plumbing and response shaping for base-branch syncing.
//
// Separated from the policy ladder in `base-branch-sync.ts` so that file reads as
// decisions (fast-forward, diverge, stash) rather than git command choreography.

import { resolve } from "node:path";

import type { RuntimeBaseBranchSyncResponse, RuntimeMemoryPushSkipReason } from "../core/api-contract";
import type { LockRequest } from "../fs/locked-file-system";
import { listGitWorktrees, resolveGitCommonDir, runGit } from "./git-utils";

export const BASE_BRANCH_SYNC_LOCKFILE_NAME = "kanban-base-branch-sync.lock";
export const STASH_MESSAGE_PREFIX = "kanban-base-branch-sync";
// The sync holds its lock across `git fetch` (network). The default 10s window is too
// short: a slow fetch - or the laptop sleeping mid-sync - makes the lock look stale, so
// another attempt steals it. 30s gives a real operation room without leaving a dead lock
// around for long.
export const BASE_BRANCH_SYNC_LOCK_STALE_MS = 30_000;

// Git refuses with these before it writes anything when local edits are in the way.
export const MERGE_OVERWRITE_ERROR_PATTERNS = [
	"would be overwritten by merge",
	"your local changes to the following files",
	"please commit your changes or stash them",
];
export const NOT_FAST_FORWARD_ERROR_PATTERN = "not possible to fast-forward";

export interface SyncState {
	baseRef: string;
	path: string | null;
	branch: string | null;
	aheadCount: number;
	behindCount: number;
	preservedLocalEdits: boolean;
	stashRef: string | null;
	/** Set when the local-only commits are all Kanban's own files. */
	memoryOnly: boolean;
	/** Why Kanban's own memory commit could not be landed, when it could not be. */
	memorySettleSkipped: RuntimeMemoryPushSkipReason | null;
}

export function buildResponse(
	state: SyncState,
	outcome: RuntimeBaseBranchSyncResponse["outcome"],
	message: string,
	error?: string,
): RuntimeBaseBranchSyncResponse {
	const okOutcomes: ReadonlySet<RuntimeBaseBranchSyncResponse["outcome"]> = new Set([
		"up-to-date",
		"fast-forwarded",
		"fast-forwarded-stashed",
		"memory-settled",
		"reconciled-rebase",
		"reconciled-merge",
	]);
	return {
		ok: okOutcomes.has(outcome),
		outcome,
		baseRef: state.baseRef,
		path: state.path,
		branch: state.branch,
		aheadCount: state.aheadCount,
		behindCount: state.behindCount,
		preservedLocalEdits: state.preservedLocalEdits,
		memoryOnly: state.memoryOnly,
		stashRef: state.stashRef,
		memorySettleSkipped: state.memorySettleSkipped,
		// The caller fills this in from the workspace checkout; the sync itself
		// only knows about the base-ref worktree.
		summary: null,
		message,
		...(error ? { error } : {}),
	};
}

export function matchesAnyPattern(text: string, patterns: readonly string[]): boolean {
	const normalized = text.toLowerCase();
	return patterns.some((pattern) => normalized.includes(pattern));
}

// A held sync lock is normally a memory push or a second sync doing its git work, which takes
// seconds - `pushMemoryOnlyCommits` no longer holds it across a model call. The default budget
// (200 x 25-50 ms) was shorter than one fetch-plus-push, so a land finishing in that window gave
// up with "Lock file is already being held" and reported a failure that was nothing of the sort.
const SYNC_LOCK_RETRIES: NonNullable<LockRequest["retries"]> = {
	retries: 600,
	factor: 1,
	minTimeout: 50,
	maxTimeout: 100,
	randomize: false,
};

export async function getSyncLock(repoPath: string): Promise<LockRequest> {
	return {
		path: await resolveGitCommonDir(repoPath),
		type: "directory",
		lockfileName: BASE_BRANCH_SYNC_LOCKFILE_NAME,
		staleMs: BASE_BRANCH_SYNC_LOCK_STALE_MS,
		retries: SYNC_LOCK_RETRIES,
	};
}

// A land also moves branch refs, so two of them on one repository is the race that produces the
// overlapping-file conflicts (two tasks rebasing onto each other's half-landed base).
//
// It cannot share `BASE_BRANCH_SYNC_LOCKFILE_NAME`: `landTaskWork` calls
// `syncBaseBranchCheckout` at the end, which takes that lock itself, and a file lock is not
// reentrant. A land can run for minutes (fetch, rebase, the repository's own pre-commit hook,
// push), so the retry budget is deliberately much longer than the sync's and the stale window
// covers a slow hook.
const TASK_LAND_LOCKFILE_NAME = "kanban-task-land.lock";
// `proper-lockfile` refreshes a held lock every `stale/2`, so a live land keeps this window fresh
// while a lock left behind by a dead one is reclaimed in 90 s rather than five minutes. The retry
// budget below (2400 x 50 ms) outlasts the window, so a stale lock is retried into rather than
// reported as another task landing.
const TASK_LAND_LOCK_STALE_MS = 90 * 1000;
const TASK_LAND_LOCK_RETRIES: NonNullable<LockRequest["retries"]> = {
	retries: 2400,
	factor: 1,
	minTimeout: 50,
	maxTimeout: 100,
	randomize: false,
};

export async function getTaskLandLock(repoPath: string): Promise<LockRequest> {
	return {
		path: await resolveGitCommonDir(repoPath),
		type: "directory",
		lockfileName: TASK_LAND_LOCKFILE_NAME,
		staleMs: TASK_LAND_LOCK_STALE_MS,
		retries: TASK_LAND_LOCK_RETRIES,
	};
}

/** Path of the worktree that has `baseRef` checked out, if there is one. */
export async function findBranchCheckoutPath(options: {
	repoPath: string;
	baseRef: string;
	excludePath?: string | null;
}): Promise<string | null> {
	const expectedRef = `refs/heads/${options.baseRef}`;
	const excluded = options.excludePath?.trim() ? resolve(options.excludePath.trim()) : null;
	for (const worktree of await listGitWorktrees(options.repoPath)) {
		if (worktree.isBare || worktree.branchRef !== expectedRef) {
			continue;
		}
		if (excluded && resolve(worktree.path) === excluded) {
			continue;
		}
		return worktree.path;
	}
	return null;
}

/**
 * Behind/ahead of `remoteRef` for the checkout at `path`. Resolved through
 * `rev-list` rather than the status branch header so a branch without upstream
 * tracking configuration still reports correct counts.
 */
export async function readAheadBehind(
	path: string,
	remoteRef: string,
): Promise<{ ahead: number; behind: number } | null> {
	const result = await runGit(path, ["rev-list", "--left-right", "--count", `${remoteRef}...HEAD`]);
	if (!result.ok) {
		return null;
	}
	const match = /^(\d+)\s+(\d+)$/.exec(result.stdout.trim());
	if (!match) {
		return null;
	}
	return { behind: Number(match[1]), ahead: Number(match[2]) };
}

export async function hasDirtyWorkTree(path: string): Promise<boolean> {
	const result = await runGit(path, ["status", "--porcelain=v1", "--untracked-files=normal"]);
	return result.ok && result.stdout.length > 0;
}
