// Land a task's work: commit its worktree, integrate the branch it lands on, push, then
// fast-forward the user's checkout of that branch.
//
// A feature landing (`targetBranch`) goes to a new branch and leaves the base ref alone. This is the
// task analogue of `linked-checkout-publish.ts`: an agent never runs raw git against a checkout it
// does not own. The task worktree *is* Kanban's own disposable checkout, so it is rebased onto
// `origin/<target>` (a detached worktree could otherwise never push); the user's checkout never is.
// The commit runs the repository's hooks, so it looks like one the user made.
import type { RuntimeTaskLandResponse } from "../core/api-contract";
import { isLockBusyError, type LockRequest, lockedFileSystem } from "../fs/locked-file-system";
import { runBaseBranchAutosync } from "./base-branch-autosync";
import { getTaskLandLock } from "./base-branch-sync-git";
import { runGit } from "./git-utils";
import { commitTaskWork } from "./task-land-commit";
import { withInFlightLand } from "./task-land-inflight";
import {
	abortIntegration,
	continueIntegration,
	hasPausedIntegration,
	readLandGitStatus,
	type TaskLandIntegrationDeps,
	type TaskLandIntegrationResult,
} from "./task-land-integration";
import { createTaskLandProgressReporter, type TaskLandProgress } from "./task-land-progress";
import { pushTaskWork } from "./task-land-push";
import { withTaskLandQueue } from "./task-land-queue";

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
	/** Live progress for the chat widget: phase, elapsed time, latest output line. */
	onProgress?: (progress: TaskLandProgress) => void;
	/** Streamed hook output, so a slow pre-commit run is visible while it happens. */
	onLine?: (line: string) => void;
	/** Rebase the worktree onto `origin/<target>` before pushing. Defaults on. */
	autoRebase?: boolean;
	/**
	 * Keep the user's checkout of `baseRef` in step with origin after the push: fast-forward, settle
	 * Kanban's memory commits, and rebase a divergence whose only local commits are memory. The
	 * browser used to decide this for whichever project it had open; a land runs it for its own
	 * project with nobody watching.
	 */
	autoRebaseDivergedBranch?: boolean;
	autoRebaseMemoryOnlyDivergence?: boolean;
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

/**
 * Serialise landings per repository.
 *
 * Two tasks landing at the same time rebase onto each other's half-landed base, which is what
 * produces the overlapping-file conflicts. The lock covers the whole land - commit, integration,
 * push - so the second caller rebases onto a settled branch. It deliberately uses its own lockfile
 * name: the sync lock this land takes at the end is not reentrant.
 */
export async function landTaskWork(options: LandTaskWorkOptions): Promise<RuntimeTaskLandResponse> {
	// Queue before the repository lock: a same-runtime queue makes the second land wait its turn
	// instead of burning its lock retries and reporting another task landing. `--abort` joins the
	// queue too: it has to wait for whatever is landing before it can unwind a paused rebase.
	const repositoryKey = options.repoPath.trim() || options.worktreePath.trim();
	return await withInFlightLand(
		options.abort ? null : options.taskId,
		async () => await withTaskLandQueue(repositoryKey, async () => await withTaskLandLock(options)),
	);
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

	const progress = createTaskLandProgressReporter(options.onProgress);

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

	progress.emit("commit", "running the repository pre-commit hook");
	const committedResult = await commitTaskWork(options.worktreePath, options.message, {
		...(options.onLine ? { onLine: options.onLine } : {}),
	});
	if (!committedResult.ok) {
		progress.emit("done", "the commit failed");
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
	progress.emit(
		"commit",
		committedResult.committed ? `committed ${committedResult.commitId ?? "the task work"}` : "nothing to commit",
	);

	const pushOutcome = await pushTaskWork({
		worktreePath: options.worktreePath,
		targetBranch,
		autoRebase: options.autoRebase !== false,
		...(options.deps ? { deps: options.deps } : {}),
		progress,
	});
	rebased = rebased || pushOutcome.rebased;
	if (pushOutcome.kind === "conflict") {
		const integrated = pushOutcome.integrated;
		progress.emit("done", `integration stopped: ${integrated.status}`);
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
	const pushed = pushOutcome.kind === "pushed";
	const lastError = pushOutcome.kind === "failed" ? pushOutcome.lastError : undefined;
	const head = await runGit(options.worktreePath, ["rev-parse", "HEAD"]);
	const commitId = head.ok ? head.stdout : null;
	if (!pushed) {
		progress.emit("done", `push to ${targetBranch} failed`);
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
	// The ladder is the runtime's own: it runs here, for this project, whether or not a browser has
	// it open. It never rewrites the user's commits - a real divergence is reported, not forced.
	if (!isFeatureLanding) {
		progress.emit("sync", `fast-forwarding ${options.baseRef}`);
	}
	const synced = isFeatureLanding
		? null
		: await runBaseBranchAutosync({
				repoPath: options.repoPath,
				baseRef: options.baseRef,
				excludePath: options.worktreePath,
				autoRebaseDivergedBranch: options.autoRebaseDivergedBranch === true,
				autoRebaseMemoryOnlyDivergence: options.autoRebaseMemoryOnlyDivergence !== false,
			}).catch(() => null);
	const ffNote =
		synced && !synced.response.ok
			? ` Pushed to ${options.baseRef}, but the local checkout was not fast-forwarded: ${synced.response.message}`
			: "";
	// A reconcile that failed already reads through `ffNote`; only its success needs a sentence.
	const reconcileNote = synced?.reconciled && synced.detail ? ` ${synced.detail}` : "";
	const branchNote = isFeatureLanding ? ` ${options.baseRef} was left untouched.` : "";

	// git prints "Everything up-to-date" on stderr; runGit folds stderr into .output.
	const nothingPushed = !committedResult.committed && !rebased;
	progress.emit(
		"done",
		nothingPushed
			? `${targetBranch} was already up to date`
			: `pushed ${commitId ?? "the task work"} to ${targetBranch}`,
	);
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
			? `${targetBranch} was already up to date with the task worktree.${branchNote}${ffNote}${reconcileNote}`
			: committedResult.committed
				? `Committed and pushed ${commitId ?? "the task work"} to ${targetBranch}.${branchNote}${ffNote}${reconcileNote}`
				: `Pushed the task work to ${targetBranch}.${branchNote}${ffNote}${reconcileNote}`,
	});
}
