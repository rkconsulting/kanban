// Land a task's work: commit its worktree, integrate the branch it lands on, push, then
// fast-forward the user's checkout of that branch.
//
// A feature landing (`targetBranch`) is the same commit-and-integrate, but the work goes to a
// NEW branch of its own and the base checkout is left alone: nothing there is fast-forwarded,
// because the user's checkout does not sit on that branch. The base ref is never moved.
//
// This is the task analogue of `linked-checkout-publish.ts`. It exists so an agent never runs
// raw git against a checkout it does not own: Kanban holds the base-branch lock, serialises the
// base-ref work, and never rebases the user's checkout (a diverged checkout is reported, not
// rewritten). The task worktree is different - it is Kanban's own disposable checkout - so
// Kanban does rebase that one, onto `origin/<target>`, because a worktree created detached from
// the base branch can never push to it once the branch has moved. A normal commit is used,
// hooks included, so it looks like one the user made.
import type { RuntimeTaskLandResponse } from "../core/api-contract";
import { type LockRequest, lockedFileSystem } from "../fs/locked-file-system";
import { syncBaseBranchCheckout } from "./base-branch-sync";
import { getTaskLandLock } from "./base-branch-sync-git";
import { runGit } from "./git-utils";
import { commitTaskWork } from "./task-land-commit";
import { withInFlightLand } from "./task-land-inflight";
import {
	abortIntegration,
	continueIntegration,
	hasPausedIntegration,
	integrateOntoOriginBase,
	readLandGitStatus,
	type TaskLandIntegrationDeps,
	type TaskLandIntegrationResult,
} from "./task-land-integration";

const MAX_PUSH_ATTEMPTS = 2;

export interface LandTaskWorkOptions {
	/** The task worktree that holds the (possibly dirty) work. */
	worktreePath: string;
	/** Main checkout the base branch belongs to; receives the fast-forward. */
	repoPath: string;
	/** Branch the task worktree was created from; the branch a normal land moves. */
	baseRef: string;
	/**
	 * Land on this branch instead of `baseRef`. It is created by the push when it does not exist
	 * yet, and the base checkout is never touched.
	 */
	targetBranch?: string;
	taskId: string;
	/** Commit message for the new commit, when there is anything to commit. */
	message: string;
	/** Rebase the worktree onto `origin/<target>` before pushing. Defaults on. */
	autoRebase?: boolean;
	/** Unwind a paused integration instead of landing anything. */
	abort?: boolean;
	deps?: TaskLandIntegrationDeps;
}

function resolveTargetBranch(options: LandTaskWorkOptions): string {
	return options.targetBranch?.trim() || options.baseRef;
}

function response(
	options: LandTaskWorkOptions,
	fields: Partial<RuntimeTaskLandResponse> & Pick<RuntimeTaskLandResponse, "ok" | "outcome" | "gitStatus" | "message">,
): RuntimeTaskLandResponse {
	return {
		committed: false,
		pushed: false,
		commitId: null,
		conflictFiles: [],
		stage: null,
		rebased: false,
		targetBranch: null,
		taskId: options.taskId,
		baseRef: options.baseRef || null,
		...fields,
	};
}

/** Put the conflicted file list into `message`, so a reader that only reads that sees it too. */
function describeIntegrationFailure(result: TaskLandIntegrationResult): string {
	if (result.conflictFiles.length === 0) {
		return result.message;
	}
	return `${result.message} Conflicted files: ${result.conflictFiles.join(", ")}. Resolve them in this worktree, run 'git add' for each one, then run 'kanban task land' again.`;
}

function isLockBusyError(error: unknown): boolean {
	return typeof error === "object" && error !== null && "code" in error && error.code === "ELOCKED";
}

/**
 * Serialise landings per repository.
 *
 * Two tasks landing at the same time rebase onto each other's half-landed base, which is what
 * produces the overlapping-file conflicts. The lock covers the whole land - commit, integration,
 * push - so the second caller rebases onto a settled branch. It deliberately uses its own lockfile
 * name: the sync lock this land takes at the end is not reentrant.
 */
export async function landTaskWork(options: LandTaskWorkOptions): Promise<RuntimeTaskLandResponse> {
	return await withInFlightLand(options.abort ? null : options.taskId, async () => await withTaskLandLock(options));
}

async function withTaskLandLock(options: LandTaskWorkOptions): Promise<RuntimeTaskLandResponse> {
	const lockSource = options.repoPath.trim() || options.worktreePath.trim();
	const lock: LockRequest | null = lockSource ? await getTaskLandLock(lockSource).catch(() => null) : null;
	if (!lock) {
		return await runLandTaskWork(options);
	}
	try {
		return await lockedFileSystem.withLock(lock, async () => await runLandTaskWork(options));
	} catch (error) {
		if (isLockBusyError(error)) {
			return response(options, {
				ok: false,
				outcome: "failed",
				gitStatus: null,
				message:
					"Another task's land is already running for this repository. Wait for it to finish, then run 'kanban task land' again - or run 'kanban task land --status' to see where your own work stands. Your own work is unaffected.",
			});
		}
		throw error;
	}
}

async function runLandTaskWork(options: LandTaskWorkOptions): Promise<RuntimeTaskLandResponse> {
	const targetBranch = resolveTargetBranch(options);
	const isFeatureLanding = targetBranch !== options.baseRef;
	if (!options.baseRef.trim()) {
		return response(options, {
			ok: false,
			outcome: "failed",
			gitStatus: null,
			message: "No base branch could be resolved for this task.",
		});
	}
	if (!targetBranch) {
		return response(options, {
			ok: false,
			outcome: "failed",
			gitStatus: null,
			message: "No branch could be resolved to land the work on.",
		});
	}
	const remoteRef = `origin/${targetBranch}`;
	const probe = await runGit(options.worktreePath, ["rev-parse", "--verify", "HEAD"]);
	if (!probe.ok) {
		return response(options, {
			ok: false,
			outcome: "no-worktree",
			gitStatus: null,
			message: "The task worktree is not available, so there is nothing to land.",
		});
	}

	if (options.abort) {
		const aborted = await abortIntegration({ worktreePath: options.worktreePath });
		return response(options, {
			ok: false,
			outcome: aborted.status === "failed" ? "failed" : "aborted",
			gitStatus: await readLandGitStatus(options.worktreePath, remoteRef),
			stage: aborted.stage,
			targetBranch,
			message: aborted.message,
			...(aborted.error ? { error: aborted.error } : {}),
		});
	}

	// A paused integration owns the worktree until it is finished, so it is resumed before
	// anything else: committing on top of a half-applied rebase would mix the two.
	let rebased = false;
	if (await hasPausedIntegration(options.worktreePath)) {
		const resumed = await continueIntegration({
			worktreePath: options.worktreePath,
			...(options.deps ? { deps: options.deps } : {}),
		});
		if (resumed.status === "conflicted" || resumed.status === "failed") {
			return response(options, {
				ok: false,
				outcome: resumed.status === "conflicted" ? "conflicted" : "failed",
				gitStatus: await readLandGitStatus(options.worktreePath, remoteRef),
				conflictFiles: resumed.conflictFiles,
				rebased: resumed.rebased,
				stage: resumed.stage,
				targetBranch,
				message: describeIntegrationFailure(resumed),
				...(resumed.error ? { error: resumed.error } : {}),
			});
		}
		rebased = resumed.rebased;
	}

	const committedResult = await commitTaskWork(options.worktreePath, options.message);
	if (!committedResult.ok) {
		return response(options, {
			ok: false,
			outcome: "failed",
			gitStatus: "uncommitted",
			stage: "commit",
			targetBranch,
			message:
				"Kanban could not commit the task work. Check the error, fix the cause (a failing pre-commit hook is the usual one), then run 'kanban task land' again.",
			error: committedResult.error,
		});
	}

	let pushed = false;
	let lastError: string | undefined;
	for (let attempt = 1; attempt <= MAX_PUSH_ATTEMPTS; attempt += 1) {
		if (options.autoRebase !== false) {
			const integrated = await integrateOntoOriginBase({
				worktreePath: options.worktreePath,
				baseRef: targetBranch,
				...(options.deps ? { deps: options.deps } : {}),
			});
			if (integrated.status === "failed" || integrated.status === "conflicted") {
				return response(options, {
					ok: false,
					outcome: integrated.status === "conflicted" ? "conflicted" : "failed",
					gitStatus: await readLandGitStatus(options.worktreePath, remoteRef),
					committed: committedResult.committed,
					conflictFiles: integrated.conflictFiles,
					rebased,
					stage: integrated.stage,
					targetBranch,
					message: describeIntegrationFailure(integrated),
					...(integrated.error ? { error: integrated.error } : {}),
				});
			}
			rebased = rebased || integrated.rebased;
		}

		const push = await runGit(options.worktreePath, ["push", "origin", `HEAD:refs/heads/${targetBranch}`]);
		if (push.ok) {
			pushed = true;
			break;
		}
		lastError = push.stderr || push.output || push.error || undefined;
		// Another task can land between our fetch and our push. One more integration round is
		// enough to win that race; anything else is a real rejection.
		if (options.autoRebase === false || !isNonFastForwardRejection(push.output)) {
			break;
		}
	}

	const head = await runGit(options.worktreePath, ["rev-parse", "HEAD"]);
	const commitId = head.ok ? head.stdout : null;
	if (!pushed) {
		return response(options, {
			ok: false,
			outcome: "failed",
			gitStatus: await readLandGitStatus(options.worktreePath, remoteRef),
			committed: committedResult.committed,
			rebased,
			stage: "push",
			targetBranch,
			commitId,
			message: `Could not push to ${targetBranch}. The work is committed in this worktree; read the error, fix the cause (credentials or a protected branch are the usual ones), then run 'kanban task land' again.`,
			...(lastError ? { error: lastError } : {}),
		});
	}

	// Only a base landing moves the user's checkout. A feature branch is not the branch the
	// checkout sits on, so there is nothing there to fast-forward and the base ref stays put.
	// Best effort either way: a diverged checkout is reported, never forced.
	const synced = isFeatureLanding
		? null
		: await syncBaseBranchCheckout({
				repoPath: options.repoPath,
				baseRef: options.baseRef,
				excludePath: options.worktreePath,
			}).catch(() => null);
	const ffNote =
		synced && !synced.ok
			? ` Pushed to ${options.baseRef}, but the local checkout was not fast-forwarded: ${synced.message}`
			: "";
	const branchNote = isFeatureLanding ? ` ${options.baseRef} was left untouched.` : "";

	// git prints "Everything up-to-date" on stderr; runGit folds stderr into .output.
	const nothingPushed = !committedResult.committed && !rebased;
	return response(options, {
		ok: true,
		outcome: nothingPushed ? "nothing-to-do" : "landed",
		committed: committedResult.committed,
		pushed: true,
		rebased,
		targetBranch,
		commitId,
		gitStatus: "pushed",
		message: nothingPushed
			? `${targetBranch} was already up to date with the task worktree.${branchNote}${ffNote}`
			: committedResult.committed
				? `Committed and pushed ${commitId ?? "the task work"} to ${targetBranch}.${branchNote}${ffNote}`
				: `Pushed the task work to ${targetBranch}.${branchNote}${ffNote}`,
	});
}

/** git reports a lost race as a non-fast-forward rejection; anything else is a real failure. */
function isNonFastForwardRejection(output: string): boolean {
	const text = output.toLowerCase();
	return text.includes("non-fast-forward") || text.includes("fetch first") || text.includes("rejected");
}
