// Capture the dirty state of a disposable checkout as one `git apply`-able patch, and store
// those patches for task worktrees that were removed.
//
// Used by the task worktree (rebuild after a broken/removed directory) and by granted
// linked checkouts (rebuild after the owning task worktree was recreated), so both keep
// the same "a rebuild must be lossless" guarantee.
import { mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";

import { lockedFileSystem } from "../fs/locked-file-system";
import { getRuntimeHomePath } from "../state/workspace-state";
import { getGitStdout, runGit } from "./git-utils";
import { normalizeTaskIdForWorktreePath } from "./task-worktree-path";

const KANBAN_TRASHED_TASK_PATCHES_DIR_NAME = "trashed-task-patches";
const TASK_PATCH_FILE_SUFFIX = ".patch";

export interface CapturedWorktreePatch {
	headCommit: string;
	/** Unified diff of every dirty path; empty when the checkout is clean. */
	patch: string;
}

export interface StoredTaskPatch {
	path: string;
	commit: string;
}

export function ensureTrailingNewline(value: string): string {
	return value.endsWith("\n") ? value : `${value}\n`;
}

export async function listUntrackedPaths(cwd: string): Promise<string[]> {
	const output = await getGitStdout(["ls-files", "--others", "--exclude-standard", "-z"], cwd, {
		trimStdout: false,
	});
	return output
		.split("\0")
		.map((path) => path.trim())
		.filter((path) => path.length > 0);
}

export async function captureWorktreePatch(cwd: string): Promise<CapturedWorktreePatch> {
	const headCommit = await getGitStdout(["rev-parse", "--verify", "HEAD"], cwd);

	const trackedResult = await runGit(cwd, ["diff", "--binary", "HEAD", "--"], { trimStdout: false });
	if (!trackedResult.ok && trackedResult.exitCode !== 1) {
		throw new Error(trackedResult.error ?? "Failed to capture tracked diff.");
	}
	const chunks = trackedResult.stdout.trim().length > 0 ? [ensureTrailingNewline(trackedResult.stdout)] : [];

	for (const relativePath of await listUntrackedPaths(cwd)) {
		const untrackedResult = await runGit(cwd, ["diff", "--binary", "--no-index", "--", "/dev/null", relativePath], {
			trimStdout: false,
		});
		if (!untrackedResult.ok && untrackedResult.exitCode !== 1) {
			continue;
		}
		if (untrackedResult.stdout.trim().length > 0) {
			chunks.push(ensureTrailingNewline(untrackedResult.stdout));
		}
	}

	return { headCommit, patch: chunks.join("") };
}

export async function writeWorktreePatch(options: {
	patchesRootPath: string;
	filename: string;
	patch: string;
}): Promise<string> {
	await mkdir(options.patchesRootPath, { recursive: true });
	const patchPath = join(options.patchesRootPath, options.filename);
	await lockedFileSystem.writeTextFileAtomic(patchPath, options.patch);
	return patchPath;
}

export async function applyWorktreePatch(options: { cwd: string; patchPath: string }): Promise<void> {
	await getGitStdout(["apply", "--binary", "--whitespace=nowarn", options.patchPath], options.cwd);
}

function getTrashedTaskPatchesRootPath(): string {
	return join(getRuntimeHomePath(), KANBAN_TRASHED_TASK_PATCHES_DIR_NAME);
}

function getTaskPatchFilePrefix(taskId: string): string {
	return `${normalizeTaskIdForWorktreePath(taskId)}.`;
}

function parseTaskPatchCommit(taskId: string, filename: string): string | null {
	const prefix = getTaskPatchFilePrefix(taskId);
	if (!filename.startsWith(prefix) || !filename.endsWith(TASK_PATCH_FILE_SUFFIX)) {
		return null;
	}
	const commit = filename.slice(prefix.length, -TASK_PATCH_FILE_SUFFIX.length).trim();
	return commit.length > 0 ? commit : null;
}

async function listTaskPatchFiles(taskId: string): Promise<string[]> {
	const patchesRootPath = getTrashedTaskPatchesRootPath();
	try {
		const entries = await readdir(patchesRootPath);
		return entries.filter((entry) => parseTaskPatchCommit(taskId, entry) !== null);
	} catch {
		return [];
	}
}

export async function deleteTaskPatchFiles(taskId: string): Promise<void> {
	const patchesRootPath = getTrashedTaskPatchesRootPath();
	const filenames = await listTaskPatchFiles(taskId);
	await Promise.all(filenames.map((filename) => rm(join(patchesRootPath, filename), { force: true })));
}

/** The newest saved patch for a task, which is the one a rebuild starts from. */
export async function findTaskPatch(taskId: string): Promise<StoredTaskPatch | null> {
	const patchesRootPath = getTrashedTaskPatchesRootPath();
	const filenames = await listTaskPatchFiles(taskId);
	const filename = filenames.sort().at(-1);
	if (!filename) {
		return null;
	}
	const commit = parseTaskPatchCommit(taskId, filename);
	if (!commit) {
		return null;
	}
	return {
		path: join(patchesRootPath, filename),
		commit,
	};
}

/**
 * Save a task worktree's dirty state before the directory is removed or rebuilt.
 *
 * The HEAD commit is returned whether or not there was anything dirty, because a clean
 * worktree still has to be rebuilt at the commit it was on.
 */
export async function captureTaskPatch(options: {
	taskId: string;
	worktreePath: string;
}): Promise<{ headCommit: string; patchWritten: boolean }> {
	const captured = await captureWorktreePatch(options.worktreePath);

	await deleteTaskPatchFiles(options.taskId);
	if (captured.patch.length === 0) {
		return { headCommit: captured.headCommit, patchWritten: false };
	}

	await writeWorktreePatch({
		patchesRootPath: getTrashedTaskPatchesRootPath(),
		filename: `${normalizeTaskIdForWorktreePath(options.taskId)}.${captured.headCommit}${TASK_PATCH_FILE_SUFFIX}`,
		patch: captured.patch,
	});
	return { headCommit: captured.headCommit, patchWritten: true };
}

export async function applyTaskPatch(patchPath: string, worktreePath: string): Promise<void> {
	await applyWorktreePatch({ cwd: worktreePath, patchPath });
}
