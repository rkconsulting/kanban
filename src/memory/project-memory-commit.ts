// Commits automatically generated memories. `.kanban/memory.md` is versioned
// with the project, so a background pass that only wrote the working tree would
// leave every checkout dirty and the distilled knowledge unshared. The commit is
// path-limited: unrelated staged or unstaged work in the user's checkout stays
// exactly as they left it.
//
// The scheduler runs every few minutes, so a busy session would otherwise pile up
// a run of memory commits between real work. When the previous commit is itself a
// memory update (and it has not been pushed yet), the new memory is folded into it
// with a partial amend, so there is only ever one memory commit between real ones.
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
 * Run a commit command, retrying once on an `index.lock` race: Kanban polls
 * `git status` on this checkout, which rewrites the index, so a lock is a clash
 * with our own reader rather than a stale lock. `--no-verify` because hooks are
 * arbitrary user code (this repo's pre-commit runs a typecheck and a test suite),
 * and a background memory pass must never pay for or be blocked by them.
 *
 * Exported because settling a diverged memory commit commits in the same checkout
 * and hits the same race.
 */
export async function runCommitWithIndexLockRetry(workTree: string, args: string[]): Promise<GitCommandResult> {
	let result = await runGit(workTree, args);
	if (!result.ok && /index\.lock/u.test(result.stderr)) {
		await new Promise((resolve) => setTimeout(resolve, INDEX_LOCK_RETRY_MS));
		result = await runGit(workTree, args);
	}
	return result;
}

function buildCommitArgs(amend: boolean, memoryPath: string): string[] {
	const args = ["commit"];
	if (amend) {
		args.push("--amend");
	}
	args.push("--no-verify", "-m", PROJECT_MEMORY_COMMIT_MESSAGE, "--", memoryPath);
	return args;
}

/** Whether HEAD has a parent, so a partial amend has something to amend on top of. */
async function hasCommitParent(workTree: string): Promise<boolean> {
	return (await runGit(workTree, ["rev-parse", "--verify", "HEAD~1"])).ok;
}

/**
 * Whether HEAD is itself a project-memory commit — that is, its only changed file
 * is the memory file. Message-agnostic, so it never folds memory into a real work
 * commit and does not depend on the message text staying constant.
 */
async function isHeadProjectMemoryCommit(workTree: string, memoryPath: string): Promise<boolean> {
	const result = await runGit(workTree, ["show", "--name-only", "--pretty=format:", "HEAD"]);
	if (!result.ok) {
		return false;
	}
	const changed = result.stdout
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean);
	return changed.length === 1 && changed[0] === memoryPath;
}

/**
 * Whether HEAD is already on the upstream branch. Amending a pushed commit would
 * rewrite published history and force a reconcile, so only local-only commits are
 * squashed. No upstream configured means there is nothing published to rewrite.
 */
async function isHeadCommitPushed(workTree: string): Promise<boolean> {
	const upstream = await runGit(workTree, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
	if (!upstream.ok || !upstream.stdout) {
		return false;
	}
	return (await runGit(workTree, ["merge-base", "--is-ancestor", "HEAD", upstream.stdout])).ok;
}

/**
 * Fold the new memory into the previous commit instead of adding another one, so a
 * run of scheduler passes leaves a single memory commit between real work commits.
 * Only safe when HEAD is a memory commit that is not yet pushed.
 */
async function shouldAmendHeadCommit(workTree: string, memoryPath: string): Promise<boolean> {
	if (!(await hasCommitParent(workTree))) {
		return false;
	}
	if (!(await isHeadProjectMemoryCommit(workTree, memoryPath))) {
		return false;
	}
	return !(await isHeadCommitPushed(workTree));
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

	const addResult = await runGit(workTree, ignored ? ["add", "-f", "--", memoryPath] : ["add", "--", memoryPath]);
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

	const amend = await shouldAmendHeadCommit(workTree, memoryPath);
	const commitResult = await runCommitWithIndexLockRetry(workTree, buildCommitArgs(amend, memoryPath));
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
