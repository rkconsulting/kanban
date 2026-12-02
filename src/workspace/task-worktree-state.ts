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
	};
}

export async function saveTaskWorktreeState(input: {
	taskId: string;
	baseRef: string;
	headCommit: string;
	savedAt?: number;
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
	});
}

export async function deleteTaskWorktreeState(taskId: string): Promise<void> {
	await rm(getTaskWorktreeStatePath(taskId), { force: true });
}
