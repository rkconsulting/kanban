// Land a task's work: commit its worktree, push that commit to its base branch, then
// fast-forward the user's checkout of that branch.
//
// A feature landing (`targetBranch`) is the same commit-and-push, but the work goes to a NEW
// branch of its own and the base checkout is left alone: nothing there is fast-forwarded,
// because the user's checkout does not sit on that branch. The base ref is never moved.
//
// This is the task analogue of `linked-checkout-publish.ts`. It exists so an agent never
// runs raw git against a checkout it does not own: Kanban holds the base-branch lock,
// serialises the base-ref work, and never rebases (a diverged checkout is reported, not
// rewritten). A normal commit is used, hooks included, so it looks like one the user made.
import type { RuntimeTaskLandResponse } from "../core/api-contract";
import { syncBaseBranchCheckout } from "./base-branch-sync";
import { runGit } from "./git-utils";

// Kanban's own `git status` polling can hold `.git/…/index.lock` for a moment during a
// commit. Wait and retry rather than failing (AGENTS: never delete the lock, never
// --no-verify).
const INDEX_LOCK_RETRY_ATTEMPTS = 5;
const INDEX_LOCK_RETRY_DELAY_MS = 1_000;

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
}

function delay(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}

function isIndexLockError(text: string): boolean {
	return text.includes("index.lock") && text.includes("File exists");
}

function resolveTargetBranch(options: LandTaskWorkOptions): string {
	return options.targetBranch?.trim() || options.baseRef;
}

function failed(
	options: LandTaskWorkOptions,
	fields: { outcome: RuntimeTaskLandResponse["outcome"]; gitStatus: RuntimeTaskLandResponse["gitStatus"] },
	message: string,
	error?: string,
): RuntimeTaskLandResponse {
	return {
		ok: false,
		outcome: fields.outcome,
		taskId: options.taskId,
		baseRef: options.baseRef || null,
		committed: false,
		pushed: false,
		commitId: null,
		targetBranch: null,
		gitStatus: fields.gitStatus,
		message,
		...(error ? { error } : {}),
	};
}

async function commitAll(
	path: string,
	message: string,
): Promise<{ ok: true; committed: boolean } | { ok: false; error: string }> {
	const status = await runGit(path, ["status", "--porcelain"]);
	if (!status.ok) {
		return { ok: false, error: status.error ?? "Could not read the task worktree status." };
	}
	if (status.stdout.length === 0) {
		return { ok: true, committed: false };
	}
	const staged = await runGit(path, ["add", "--all"]);
	if (!staged.ok) {
		return { ok: false, error: staged.error ?? "Could not stage the task changes." };
	}
	for (let attempt = 1; attempt <= INDEX_LOCK_RETRY_ATTEMPTS; attempt += 1) {
		const commit = await runGit(path, ["commit", "-m", message]);
		if (commit.ok) {
			return { ok: true, committed: true };
		}
		const text = `${commit.stdout}\n${commit.stderr}\n${commit.error ?? ""}`;
		if (isIndexLockError(text) && attempt < INDEX_LOCK_RETRY_ATTEMPTS) {
			await delay(INDEX_LOCK_RETRY_DELAY_MS);
			continue;
		}
		return { ok: false, error: commit.error ?? (commit.stderr || commit.stdout || "The commit failed.") };
	}
	return { ok: false, error: "The commit kept hitting a busy index lock; try again shortly." };
}

export async function landTaskWork(options: LandTaskWorkOptions): Promise<RuntimeTaskLandResponse> {
	const targetBranch = resolveTargetBranch(options);
	const isFeatureLanding = targetBranch !== options.baseRef;
	if (!options.baseRef.trim()) {
		return failed(options, { outcome: "failed", gitStatus: null }, "No base branch could be resolved for this task.");
	}
	if (!targetBranch) {
		return failed(
			options,
			{ outcome: "failed", gitStatus: null },
			"No branch could be resolved to land the work on.",
		);
	}
	const probe = await runGit(options.worktreePath, ["rev-parse", "--verify", "HEAD"]);
	if (!probe.ok) {
		return failed(
			options,
			{ outcome: "no-worktree", gitStatus: null },
			"The task worktree is not available, so there is nothing to land.",
			probe.error ?? undefined,
		);
	}

	const committedResult = await commitAll(options.worktreePath, options.message);
	if (!committedResult.ok) {
		return failed(
			options,
			{ outcome: "failed", gitStatus: "uncommitted" },
			"Could not commit the task work.",
			committedResult.error,
		);
	}

	const head = await runGit(options.worktreePath, ["rev-parse", "HEAD"]);
	const commitId = head.ok ? head.stdout : null;

	const pushed = await runGit(options.worktreePath, ["push", "origin", `HEAD:refs/heads/${targetBranch}`]);
	if (!pushed.ok) {
		return {
			...failed(
				options,
				{ outcome: "failed", gitStatus: committedResult.committed ? "committed" : "uncommitted" },
				`Could not push to ${targetBranch}.`,
				pushed.error ?? undefined,
			),
			committed: committedResult.committed,
			commitId,
		};
	}

	// Only a base landing moves the user's checkout. A feature branch is not the branch the
	// checkout sits on, so there is nothing there to fast-forward and the base ref stays put.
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
	const nothingPushed = !committedResult.committed && pushed.output.includes("Everything up-to-date");
	return {
		ok: true,
		outcome: nothingPushed ? "nothing-to-do" : "landed",
		taskId: options.taskId,
		baseRef: options.baseRef,
		committed: committedResult.committed,
		pushed: true,
		commitId,
		targetBranch,
		gitStatus: "pushed",
		message: nothingPushed
			? `${targetBranch} was already up to date with the task worktree.${branchNote}${ffNote}`
			: committedResult.committed
				? `Committed and pushed ${commitId ?? "the task work"} to ${targetBranch}.${branchNote}${ffNote}`
				: `Pushed the task work to ${targetBranch}.${branchNote}${ffNote}`,
	};
}
