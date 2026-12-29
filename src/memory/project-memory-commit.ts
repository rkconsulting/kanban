// Commits automatically generated memories. `.kanban/memory.md` is versioned
// with the project, so a background pass that only wrote the working tree would
// leave every checkout dirty and the distilled knowledge unshared. The commit is
// path-limited: unrelated staged or unstaged work in the user's checkout stays
// exactly as they left it.
//
// The scheduler runs every few minutes, so the commit is taken inside the same repo-level lock
// the base-branch sync uses: the land's fast-forward and this commit write the user's index, and
// two writers in the same second is how a land ended up reporting "Lock file is already being
// held" instead of fast-forwarding.
//
// It never amends. Folding a run of memory commits into one is the *push* path's job, where the
// `--force-with-lease` against the exact commit Kanban fetched proves origin's tip is still the
// memory commit being replaced. Amending locally cannot prove that: a memory commit that was
// already pushed looks local while the remote-tracking ref is stale, and rewriting a landed
// commit is exactly how a checkout ends up forked from origin.
import { existsSync, realpathSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { isLockBusyError, lockedFileSystem } from "../fs/locked-file-system";
import { getSyncLock } from "../workspace/base-branch-sync-git";
import { type GitCommandResult, type RunGitOptions, runGit } from "../workspace/git-utils";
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

export const PROJECT_MEMORY_COMMIT_MESSAGE = "[UPD] update project memory";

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

/** Whether HEAD already tracks `memoryPath` (an ignored-but-committed memory file). */
async function isTrackedInHead(workTree: string, memoryPath: string): Promise<boolean> {
	return (await runGit(workTree, ["cat-file", "-e", `HEAD:${memoryPath}`])).ok;
}

/**
 * Run a git command, retrying once on an `index.lock` race: Kanban polls `git status` on this
 * checkout, which rewrites the index, so a lock is a clash with our own reader rather than a
 * stale lock. `--no-verify` belongs to the caller: hooks are arbitrary user code (this repo's
 * pre-commit runs a typecheck and a test suite), and a background memory pass must never pay for
 * or be blocked by them.
 *
 * Exported because moving the checkout onto a memory commit hits the same race.
 */
export async function runGitWithIndexLockRetry(
	workTree: string,
	args: string[],
	options: RunGitOptions = {},
): Promise<GitCommandResult> {
	let result = await runGit(workTree, args, options);
	if (!result.ok && /index\.lock/u.test(result.stderr)) {
		await new Promise((resolve) => setTimeout(resolve, INDEX_LOCK_RETRY_MS));
		result = await runGit(workTree, args, options);
	}
	return result;
}

/** A memory commit is always a new commit: see the note at the top of this file. */
function buildCommitArgs(memoryPath: string): string[] {
	return ["commit", "--no-verify", "-m", PROJECT_MEMORY_COMMIT_MESSAGE, "--", memoryPath];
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
	// A memory file that git ignores is normally off limits. One that is *already tracked*
	// on HEAD is not: leaving it untracked in the working tree is exactly what makes a
	// fast-forward refuse to overwrite it, so a tracked file stays ours to commit.
	const ignored = (await runGit(workTree, ["check-ignore", "-q", "--", memoryPath])).ok;
	if (ignored && !(await isTrackedInHead(workTree, memoryPath))) {
		return toSkipped("memory_ignored_by_git");
	}

	const addArgs = ignored ? ["add", "-f", "--", memoryPath] : ["add", "--", memoryPath];
	const addResult = await runGitWithIndexLockRetry(workTree, addArgs);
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

	const commitResult = await runGitWithIndexLockRetry(workTree, buildCommitArgs(memoryPath));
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

export interface CommitProjectMemoryOptions {
	/**
	 * `false` for a caller that already holds the base-branch sync lock. A file lock is not
	 * reentrant, so the callers inside that lock must not take it again.
	 */
	lock?: boolean;
}

/**
 * Commit `.kanban/memory.md` for a project. Best-effort and never throws: the
 * memory is already saved, so a checkout that cannot take the commit right now
 * reports why instead of failing the memory pass.
 */
export async function commitProjectMemory(
	repoRoot: string,
	options: CommitProjectMemoryOptions = {},
): Promise<ProjectMemoryCommitResult> {
	try {
		if (options.lock === false) {
			return await commitMemoryFile(repoRoot);
		}
		const lock = await getSyncLock(repoRoot).catch(() => null);
		if (!lock) {
			return await commitMemoryFile(repoRoot);
		}
		return await lockedFileSystem.withLock(lock, async () => await commitMemoryFile(repoRoot));
	} catch (error) {
		if (isLockBusyError(error)) {
			return toFailure("Another Kanban operation is moving this checkout; the memory stays uncommitted.");
		}
		return toFailure(toMessage(error));
	}
}
