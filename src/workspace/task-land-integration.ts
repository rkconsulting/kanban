// Integrating a moved base branch into a task worktree.
//
// A task worktree is created detached from its base branch, so as soon as anything else
// pushes to that branch - another task landing, an auto-memory commit - the worktree HEAD is
// no longer a descendant of it and a plain push can never succeed. Kanban therefore brings
// the worktree up to date itself, inside the worktree it owns, before pushing.
//
// Two rules make that safe:
//   * conflicts confined to Kanban's own `.kanban/` files are resolved here, by merging the
//     two memory versions; a task agent should never be handed a memory conflict;
//   * anything else is left paused in the worktree with the file list, so the caller can
//     report it (or an agent can resolve it) and the next `land` resumes it. Nothing is ever
//     pushed from a half-applied rebase.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { createGitProcessEnv } from "../core/git-process-env";
import { lockedFileSystem } from "../fs/locked-file-system";
import { isMemoryOnlyPaths } from "../memory/memory-path-scope";
import { mergeProjectMemoryContent } from "../memory/project-memory-merge";
import { readInProgressGitOperation } from "./base-branch-reconcile";
import { runGit } from "./git-utils";

export type TaskLandIntegrationStatus = "no-remote" | "up-to-date" | "rebased" | "conflicted" | "failed";

export interface TaskLandIntegrationResult {
	status: TaskLandIntegrationStatus;
	/** True when the worktree HEAD now sits on top of `origin/<base>`. */
	rebased: boolean;
	/** True when a rebase was left paused in the worktree, so the next land resumes it. */
	paused: boolean;
	/** Files that still conflict, repository-relative. */
	conflictFiles: string[];
	/** Which sub-step stopped: fetching the base ref, or integrating it. Null when nothing failed. */
	stage: "fetch" | "integrate" | null;
	message: string;
	error: string | null;
}

export interface TaskLandIntegrationDeps {
	/** Injectable so tests can merge memory without a model. */
	mergeMemory?: typeof mergeProjectMemoryContent;
}

// A rebase must never wait for an editor or a credential prompt: it runs in the runtime.
const NON_INTERACTIVE_ENV = createGitProcessEnv({ GIT_EDITOR: "true", GIT_TERMINAL_PROMPT: "0" });
const MAX_INTEGRATION_ATTEMPTS = 2;

function result(
	status: TaskLandIntegrationStatus,
	message: string,
	fields: Partial<Omit<TaskLandIntegrationResult, "status" | "message">> = {},
): TaskLandIntegrationResult {
	return {
		status,
		rebased: fields.rebased ?? status === "rebased",
		paused: fields.paused ?? status === "conflicted",
		conflictFiles: fields.conflictFiles ?? [],
		stage: fields.stage ?? (status === "failed" || status === "conflicted" ? "integrate" : null),
		message,
		error: fields.error ?? null,
	};
}

/** git's wording when the replayed commit has nothing left to apply. */
function isNoChangesToCommit(output: string): boolean {
	const text = output.toLowerCase();
	return text.includes("no changes") || text.includes("did you forget to use 'git add'");
}

/** A reboot in progress is a rebase we own; other operations are somebody else's problem. */
export async function hasPausedIntegration(worktreePath: string): Promise<boolean> {
	return (await readInProgressGitOperation(worktreePath)) === "rebase";
}

/** Repository-relative paths git has left unmerged. */
export async function listConflictFiles(worktreePath: string): Promise<string[]> {
	const result = await runGit(worktreePath, ["diff", "--name-only", "--diff-filter=U"]);
	if (!result.ok) {
		return [];
	}
	return result.stdout
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
}

/** Paths whose file still contains conflict markers, i.e. a staged but unresolved edit. */
export async function findConflictMarkers(worktreePath: string, paths: readonly string[]): Promise<string[]> {
	const withMarkers: string[] = [];
	for (const path of paths) {
		const content = await readFile(join(worktreePath, path), "utf8").catch(() => null);
		if (content === null) {
			continue;
		}
		if (/^(?:<{7}|={7}|>{7})(?:\s|$)/mu.test(content)) {
			withMarkers.push(path);
		}
	}
	return withMarkers;
}

async function readStage(worktreePath: string, stage: number, path: string): Promise<string> {
	const result = await runGit(worktreePath, ["show", `:${stage}:${path}`]);
	return result.ok ? result.stdout : "";
}

/**
 * Resolve conflicts that only touch Kanban's own files by merging the two versions.
 *
 * In a rebase the merge stages are: 1 = common ancestor, 2 = the upstream side (origin),
 * 3 = the commit being replayed (this worktree). "Ours" for the merge is therefore stage 3.
 */
async function resolveKanbanFileConflicts(
	worktreePath: string,
	conflictFiles: string[],
	deps: TaskLandIntegrationDeps,
): Promise<boolean> {
	if (!isMemoryOnlyPaths(conflictFiles)) {
		return false;
	}
	const merge = deps.mergeMemory ?? mergeProjectMemoryContent;
	for (const path of conflictFiles) {
		const merged = await merge({
			repoRoot: worktreePath,
			base: await readStage(worktreePath, 1, path),
			ours: await readStage(worktreePath, 3, path),
			theirs: await readStage(worktreePath, 2, path),
		});
		if (!merged.content.trim()) {
			return false;
		}
		await lockedFileSystem.writeTextFileAtomic(join(worktreePath, path), `${merged.content.replace(/\s+$/u, "")}\n`);
		const staged = await runGit(worktreePath, ["add", "--", path]);
		if (!staged.ok) {
			return false;
		}
	}
	return true;
}

/** Continue a paused rebase, resolving Kanban-owned conflicts on the way. */
async function continueRebase(
	worktreePath: string,
	deps: TaskLandIntegrationDeps,
	attempt = 1,
): Promise<TaskLandIntegrationResult> {
	const unmerged = await listConflictFiles(worktreePath);
	if (unmerged.length > 0) {
		const resolved = await resolveKanbanFileConflicts(worktreePath, unmerged, deps);
		if (!resolved) {
			return result("conflicted", `${unmerged.length} file(s) still conflict when integrating the base branch.`, {
				conflictFiles: unmerged,
				paused: true,
				rebased: false,
			});
		}
	}
	const staged = await runGit(worktreePath, ["diff", "--cached", "--name-only"]);
	const stagedPaths = staged.ok ? staged.stdout.split("\n").filter((line) => line.trim().length > 0) : [];
	const withMarkers = await findConflictMarkers(worktreePath, stagedPaths);
	if (withMarkers.length > 0) {
		return result("conflicted", `Resolve the conflict markers in ${withMarkers.length} file(s) first.`, {
			conflictFiles: withMarkers,
			paused: true,
			rebased: false,
		});
	}

	const continued = await runGit(worktreePath, ["rebase", "--continue"], { env: NON_INTERACTIVE_ENV });
	if (continued.ok) {
		return result("rebased", "Integrated the base branch into the task worktree.");
	}
	// A conflict resolved by taking the incoming version leaves that commit with no change at all.
	// `git rebase --continue` then refuses ("No changes - did you forget to use 'git add'?"), and
	// the only correct step is to skip a commit that is already applied upstream.
	if (isNoChangesToCommit(`${continued.stdout}\n${continued.stderr}`) && attempt < MAX_INTEGRATION_ATTEMPTS) {
		const skipped = await runGit(worktreePath, ["rebase", "--skip"], { env: NON_INTERACTIVE_ENV });
		if (skipped.ok) {
			return result(
				"rebased",
				"Integrated the base branch into the task worktree; a commit was already applied upstream and was skipped.",
			);
		}
	}
	const remaining = await listConflictFiles(worktreePath);
	if (remaining.length > 0 && attempt < MAX_INTEGRATION_ATTEMPTS) {
		return await continueRebase(worktreePath, deps, attempt + 1);
	}
	if (remaining.length > 0) {
		return result("conflicted", `${remaining.length} file(s) still conflict when integrating the base branch.`, {
			conflictFiles: remaining,
			paused: true,
			rebased: false,
		});
	}
	// The rebase stopped for a reason that is not a conflict - every conflict was already staged
	// and the agent may have resolved them. Never abort here: `git rebase --abort` would throw the
	// agent's resolution away, which is exactly the "land lost my work" failure. Keep it paused and
	// let the caller report how to finish it or to unwind it deliberately.
	return result(
		"failed",
		"The rebase is paused in the task worktree and git could not continue it. Read the error, fix the cause, then run 'kanban task land' again; run 'kanban task land --abort' to unwind it instead.",
		{
			paused: true,
			rebased: false,
			error: continued.stderr || continued.output || null,
		},
	);
}

/** Resume a paused integration without fetching anything new. */
export async function continueIntegration(options: {
	worktreePath: string;
	deps?: TaskLandIntegrationDeps;
}): Promise<TaskLandIntegrationResult> {
	if (!(await hasPausedIntegration(options.worktreePath))) {
		return result("up-to-date", "No integration is in progress.");
	}
	return await continueRebase(options.worktreePath, options.deps ?? {});
}

/** Unwind a paused integration, restoring the worktree HEAD the task had before it. */
export async function abortIntegration(options: { worktreePath: string }): Promise<TaskLandIntegrationResult> {
	if (!(await hasPausedIntegration(options.worktreePath))) {
		return result("up-to-date", "No integration is in progress, so there is nothing to abort.");
	}
	const aborted = await runGit(options.worktreePath, ["rebase", "--abort"]);
	if (!aborted.ok) {
		return result("failed", "Could not abort the integration.", {
			error: aborted.stderr || aborted.output || null,
		});
	}
	return result("up-to-date", "Aborted the integration; the task worktree is back to its own commits.", {
		rebased: false,
		paused: false,
	});
}

/**
 * Bring the worktree onto `origin/<base>`: a no-op when it already descends from it, a
 * resume when a rebase is paused, and otherwise a fresh rebase.
 */
export async function integrateOntoOriginBase(options: {
	worktreePath: string;
	baseRef: string;
	deps?: TaskLandIntegrationDeps;
}): Promise<TaskLandIntegrationResult> {
	const deps = options.deps ?? {};
	const worktreePath = options.worktreePath;
	const remoteRef = `origin/${options.baseRef}`;
	const fetched = await runGit(worktreePath, ["fetch", "origin", options.baseRef]);
	// A branch that does not exist on origin yet (a new feature landing) makes the fetch itself
	// fail; there is simply nothing to integrate, and the push creates it.
	if (!(await runGit(worktreePath, ["rev-parse", "--verify", remoteRef])).ok) {
		return result("no-remote", `${remoteRef} does not exist yet, so there is nothing to integrate.`);
	}
	if (!fetched.ok) {
		return result("failed", `Could not fetch ${options.baseRef} from origin.`, {
			stage: "fetch",
			error: fetched.error ?? null,
		});
	}
	if (await hasPausedIntegration(worktreePath)) {
		return await continueRebase(worktreePath, deps);
	}
	if ((await runGit(worktreePath, ["merge-base", "--is-ancestor", remoteRef, "HEAD"])).ok) {
		return result("up-to-date", `The task worktree already contains ${remoteRef}.`);
	}

	const rebased = await runGit(worktreePath, ["rebase", remoteRef], { env: NON_INTERACTIVE_ENV });
	if (rebased.ok) {
		return result("rebased", `Rebased the task worktree onto ${remoteRef}.`);
	}
	const conflictFiles = await listConflictFiles(worktreePath);
	if (conflictFiles.length === 0) {
		await runGit(worktreePath, ["rebase", "--abort"]);
		return result("failed", `Could not rebase the task worktree onto ${remoteRef}; it was left as it was.`, {
			error: rebased.stderr || rebased.output || null,
		});
	}
	// Kanban's own files are ours to reconcile, so the caller never sees a memory conflict.
	if (await resolveKanbanFileConflicts(worktreePath, conflictFiles, deps)) {
		return await continueRebase(worktreePath, deps);
	}
	return result("conflicted", `${conflictFiles.length} file(s) conflict with ${remoteRef}.`, {
		conflictFiles,
		paused: true,
		rebased: false,
	});
}

/**
 * The git status a caller should report, read from the worktree instead of guessed from
 * whether this run happened to create a commit.
 */
export async function readLandGitStatus(
	worktreePath: string,
	remoteRef: string,
): Promise<"uncommitted" | "committed" | "pushed"> {
	const status = await runGit(worktreePath, ["status", "--porcelain"]);
	if (!status.ok || status.stdout.length > 0) {
		return "uncommitted";
	}
	const pushed = await runGit(worktreePath, ["merge-base", "--is-ancestor", "HEAD", remoteRef]);
	return pushed.ok ? "pushed" : "committed";
}
