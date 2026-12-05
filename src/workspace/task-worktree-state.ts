import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";

import { lockedFileSystem } from "../fs/locked-file-system";
import { getRuntimeHomePath } from "../state/workspace-state";
import { normalizeTaskIdForWorktreePath } from "./task-worktree-path";

const KANBAN_TASK_WORKTREE_STATE_DIR_NAME = "task-worktree-state";
const TASK_WORKTREE_STATE_FILE_SUFFIX = ".json";

/**
 * Persisted state for a task worktree that no longer exists on disk.
 *
 * `headCommit` is the worktree HEAD commit captured when the worktree was removed. It is
 * deliberately independent of the saved patch, which only covers *dirty* working-tree
 * changes: a clean worktree that had its own commits still needs `headCommit` to come
 * back intact instead of being re-created at the task base ref.
 */
export interface TaskWorktreeStateRecord {
	taskId: string;
	baseRef: string;
	headCommit: string;
	savedAt: number;
	/** Granted checkouts that lived inside this worktree, so a rebuild restores them too. */
	linkedCheckouts: TaskWorktreeLinkedCheckoutState[];
}

/**
 * Saved state for one granted checkout (`<worktree>/.kanban/checkouts/<label>`).
 *
 * A linked checkout is deleted together with the task worktree, so it needs the same
 * lossless treatment as the worktree itself: its own HEAD commit always, and its dirty
 * patch when it had one.
 */
export interface TaskWorktreeLinkedCheckoutState {
	label: string;
	repoPath: string;
	baseRef: string;
	headCommit: string;
	patchPath: string | null;
}

export function getTaskWorktreeStateDirPath(): string {
	return join(getRuntimeHomePath(), KANBAN_TASK_WORKTREE_STATE_DIR_NAME);
}

function getTaskWorktreeStatePath(taskId: string): string {
	return join(
		getTaskWorktreeStateDirPath(),
		`${normalizeTaskIdForWorktreePath(taskId)}${TASK_WORKTREE_STATE_FILE_SUFFIX}`,
	);
}

function isCommitHash(value: string): boolean {
	return /^[0-9a-f]{7,64}$/u.test(value);
}

function parseTaskWorktreeState(value: unknown): TaskWorktreeStateRecord | null {
	if (!value || typeof value !== "object") {
		return null;
	}
	const candidate = value as Record<string, unknown>;
	const taskId = typeof candidate.taskId === "string" ? candidate.taskId.trim() : "";
	const baseRef = typeof candidate.baseRef === "string" ? candidate.baseRef.trim() : "";
	const headCommit = typeof candidate.headCommit === "string" ? candidate.headCommit.trim() : "";
	const savedAt = typeof candidate.savedAt === "number" ? candidate.savedAt : 0;
	if (!taskId || !isCommitHash(headCommit)) {
		return null;
	}
	return {
		taskId,
		baseRef,
		headCommit,
		savedAt: Number.isFinite(savedAt) ? savedAt : 0,
		linkedCheckouts: parseLinkedCheckouts(candidate.linkedCheckouts),
	};
}

function parseLinkedCheckouts(value: unknown): TaskWorktreeLinkedCheckoutState[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const records: TaskWorktreeLinkedCheckoutState[] = [];
	for (const entry of value) {
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
			continue;
		}
		const candidate = entry as Record<string, unknown>;
		const label = typeof candidate.label === "string" ? candidate.label.trim() : "";
		const repoPath = typeof candidate.repoPath === "string" ? candidate.repoPath.trim() : "";
		if (!label || !repoPath) {
			continue;
		}
		records.push({
			label,
			repoPath,
			baseRef: typeof candidate.baseRef === "string" ? candidate.baseRef.trim() : "",
			headCommit: typeof candidate.headCommit === "string" ? candidate.headCommit.trim() : "",
			patchPath:
				typeof candidate.patchPath === "string" && candidate.patchPath.trim() ? candidate.patchPath.trim() : null,
		});
	}
	return records;
}

export async function saveTaskWorktreeState(input: {
	taskId: string;
	baseRef: string;
	headCommit: string;
	savedAt?: number;
	linkedCheckouts?: TaskWorktreeLinkedCheckoutState[];
}): Promise<void> {
	const headCommit = input.headCommit.trim();
	if (!isCommitHash(headCommit)) {
		throw new Error(`Invalid task worktree head commit: "${input.headCommit}".`);
	}
	const record: TaskWorktreeStateRecord = {
		taskId: normalizeTaskIdForWorktreePath(input.taskId),
		baseRef: input.baseRef.trim(),
		headCommit,
		savedAt: input.savedAt ?? Date.now(),
		linkedCheckouts: input.linkedCheckouts ?? [],
	};
	await lockedFileSystem.writeJsonFileAtomic(getTaskWorktreeStatePath(record.taskId), record, {
		lock: null,
	});
}

export async function readTaskWorktreeState(taskId: string): Promise<TaskWorktreeStateRecord | null> {
	try {
		const raw = await readFile(getTaskWorktreeStatePath(taskId), "utf8");
		return parseTaskWorktreeState(JSON.parse(raw));
	} catch {
		return null;
	}
}

/**
 * Keep the recorded head commit in sync with a healthy worktree.
 *
 * Ensure runs on every task start, so refreshing here means the "last known" commit is
 * available even when the worktree is later deleted or corrupted before `deleteTaskWorktree`
 * gets a chance to record it.
 */
export async function refreshTaskWorktreeState(input: {
	taskId: string;
	baseRef: string;
	headCommit: string;
}): Promise<void> {
	const normalizedBaseRef = input.baseRef.trim();
	const existing = await readTaskWorktreeState(input.taskId);
	if (existing && existing.headCommit === input.headCommit.trim() && existing.baseRef === normalizedBaseRef) {
		return;
	}
	await saveTaskWorktreeState({
		taskId: input.taskId,
		baseRef: normalizedBaseRef,
		headCommit: input.headCommit,
		// A refresh only tracks the worktree head; the granted checkouts recorded at delete
		// time must survive it.
		linkedCheckouts: existing?.linkedCheckouts ?? [],
	});
}

export async function deleteTaskWorktreeState(taskId: string): Promise<void> {
	await rm(getTaskWorktreeStatePath(taskId), { force: true });
}
