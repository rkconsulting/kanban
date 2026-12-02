// Commits automatically generated memories. `.kanban/memory.md` is versioned
// with the project, so a background pass that only wrote the working tree would
// leave every checkout dirty and the distilled knowledge unshared. The commit is
// path-limited: unrelated staged or unstaged work in the user's checkout stays
// exactly as they left it.
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { type GitCommandResult, runGit } from "../workspace/git-utils";
import { getProjectMemoryPath } from "./project-memory-paths";

export type ProjectMemoryCommitSkipReason =
	| "not_a_git_repository"
	| "git_operation_in_progress"
	| "memory_ignored_by_git"
	| "no_memory_changes";

export interface ProjectMemoryCommitResult {
	committed: boolean;
	/** HEAD after the commit, when one was created. */
	commit: string | null;
	skipReason: ProjectMemoryCommitSkipReason | null;
	error: string | null;
}

export const PROJECT_MEMORY_COMMIT_MESSAGE = "chore(memory): update project memory";

/**
 * Files git writes while an operation is still being resolved. A path-limited
 * commit is refused mid-merge anyway, and creating one in the middle of a
 * rebase/cherry-pick would join work the user has not finished, so the pass
 * waits for the next one.
 */
const IN_PROGRESS_MARKERS = ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"];
const INDEX_LOCK_RETRY_MS = 1000;

function toSkipped(skipReason: ProjectMemoryCommitSkipReason): ProjectMemoryCommitResult {
	return { committed: false, commit: null, skipReason, error: null };
}

function toFailure(error: string): ProjectMemoryCommitResult {
	return { committed: false, commit: null, skipReason: null, error };
}

function toMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function hasGitOperationInProgress(workTree: string): Promise<boolean> {
	const gitDirResult = await runGit(workTree, ["rev-parse", "--git-dir"]);
	if (!gitDirResult.ok || !gitDirResult.stdout) {
		return false;
	}
	// A linked worktree keeps its own state under `.git/worktrees/<id>`, which is
	// exactly what `--git-dir` reports here.
	const gitDir = isAbsolute(gitDirResult.stdout) ? gitDirResult.stdout : resolve(workTree, gitDirResult.stdout);
	return IN_PROGRESS_MARKERS.some((marker) => existsSync(join(gitDir, marker)));
}

async function runCommit(workTree: string, memoryPath: string): Promise<GitCommandResult> {
	// `--no-verify`: hooks are arbitrary user code (this repo's pre-commit runs a
	// typecheck and a test suite), and a background memory pass must never pay for
	// or be blocked by them.
	return await runGit(workTree, ["commit", "--no-verify", "-m", PROJECT_MEMORY_COMMIT_MESSAGE, "--", memoryPath]);
}

async function commitMemoryFile(repoRoot: string): Promise<ProjectMemoryCommitResult> {
	const workTreeResult = await runGit(repoRoot, ["rev-parse", "--show-toplevel"]);
	if (!workTreeResult.ok || !workTreeResult.stdout) {
		return toSkipped("not_a_git_repository");
	}
	// Symlinked roots (`/tmp` -> `/private/tmp`, bind mounts) are real: git reports
	// the resolved path while Kanban holds the one it was configured with.
	const workTree = realpathSync.native(workTreeResult.stdout);
	if (await hasGitOperationInProgress(workTree)) {
		return toSkipped("git_operation_in_progress");
	}

	// Git only accepts pathspecs inside its work tree, and the repo root Kanban
	// knows may itself be a subdirectory of the checkout git reports.
	const memoryPath = relative(workTree, getProjectMemoryPath(realpathSync.native(repoRoot)));
	if (memoryPath.startsWith("..")) {
		return toSkipped("not_a_git_repository");
	}
	if ((await runGit(workTree, ["check-ignore", "-q", "--", memoryPath])).ok) {
		return toSkipped("memory_ignored_by_git");
	}

	const addResult = await runGit(workTree, ["add", "--", memoryPath]);
	if (!addResult.ok) {
		return toFailure(addResult.error ?? "Failed to stage the project memory file.");
	}
	const diffResult = await runGit(workTree, ["diff", "--cached", "--quiet", "--", memoryPath]);
	if (diffResult.ok) {
		return toSkipped("no_memory_changes");
	}
	if (diffResult.exitCode !== 1) {
		return toFailure(diffResult.error ?? "Failed to inspect project memory changes.");
	}

	let commitResult = await runCommit(workTree, memoryPath);
	if (!commitResult.ok && /index\.lock/u.test(commitResult.stderr)) {
		// Kanban polls `git status` on this checkout, which rewrites the index: that
		// is a race with our own reader, not a stale lock. Wait and try once more.
		await new Promise((resolve) => setTimeout(resolve, INDEX_LOCK_RETRY_MS));
		commitResult = await runCommit(workTree, memoryPath);
	}
	if (!commitResult.ok) {
		return toFailure(commitResult.error ?? "Failed to commit the project memory file.");
	}

	const headResult = await runGit(workTree, ["rev-parse", "HEAD"]);
	return {
		committed: true,
		commit: headResult.ok ? headResult.stdout : null,
		skipReason: null,
		error: null,
	};
}

/**
 * Commit `.kanban/memory.md` for a project. Best-effort and never throws: the
 * memory is already saved, so a checkout that cannot take the commit right now
 * reports why instead of failing the memory pass.
 */
export async function commitProjectMemory(repoRoot: string): Promise<ProjectMemoryCommitResult> {
	try {
		return await commitMemoryFile(repoRoot);
	} catch (error) {
		return toFailure(toMessage(error));
	}
}
