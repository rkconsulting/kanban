// Agent-assisted conflict resolution, part 2: verify the scratch worktree and land
// it on the branch.
//
// The agent is never trusted blindly. Before anything moves, the result must prove
// that it is a rebase of the same number of commits onto the current origin tip,
// with no unresolved operation and a clean tree. Only then is the branch ref moved,
// and the user's uncommitted work goes through the stash ladder so it cannot be
// lost.

import type { RuntimeBranchReconcileWorktreeLandResponse } from "../core/api-contract";
import { invalidateGitRepositoryInfo } from "../state/workspace-state";
import { readInProgressGitOperation } from "./base-branch-reconcile";
import { isReconcileWorktreePath, removeReconcileWorktree } from "./base-branch-reconcile-worktree";
import { findBranchCheckoutPath } from "./base-branch-sync-git";
import { runGitWithStashedWorkTree } from "./base-branch-sync-stash";
import { runGit } from "./git-utils";

export interface ReconcileWorktreeVerification {
	ok: boolean;
	head: string | null;
	message: string;
}

/** Read `git rev-list --count <range>` as a number, or null. */
async function readCommitCount(path: string, range: string): Promise<number | null> {
	const result = await runGit(path, ["rev-list", "--count", range]);
	if (!result.ok) {
		return null;
	}
	const parsed = Number.parseInt(result.stdout.trim(), 10);
	return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Prove the scratch worktree holds a finished rebase of exactly the commits the
 * branch already had, on top of the current `origin/<baseRef>`.
 */
export async function verifyReconcileWorktree(options: {
	worktreePath: string;
	remoteRef: string;
	expectedLocalCommits: number;
}): Promise<ReconcileWorktreeVerification> {
	const { worktreePath, remoteRef, expectedLocalCommits } = options;
	const fail = (message: string): ReconcileWorktreeVerification => ({ ok: false, head: null, message });

	if (!isReconcileWorktreePath(worktreePath)) {
		return fail("Refusing to land a worktree Kanban did not create.");
	}

	const inProgress = await readInProgressGitOperation(worktreePath);
	if (inProgress) {
		return fail(`The scratch worktree still has a ${inProgress} in progress.`);
	}

	const status = await runGit(worktreePath, ["status", "--porcelain=v1", "--untracked-files=normal"]);
	if (!status.ok) {
		return fail("Could not read the scratch worktree status.");
	}
	if (status.stdout.length > 0) {
		return fail("The scratch worktree still has uncommitted changes; commit or discard them first.");
	}

	const remoteAncestor = await runGit(worktreePath, ["merge-base", "--is-ancestor", remoteRef, "HEAD"]);
	if (!remoteAncestor.ok) {
		return fail(`The scratch worktree is not rebased onto ${remoteRef}.`);
	}

	const commitCount = await readCommitCount(worktreePath, `${remoteRef}..HEAD`);
	if (commitCount === null) {
		return fail("Could not count the commits in the scratch worktree.");
	}
	if (commitCount !== expectedLocalCommits) {
		return fail(
			`The scratch worktree holds ${commitCount} commit(s) but ${expectedLocalCommits} were expected, so it is not a clean rebase of your work.`,
		);
	}

	const head = await runGit(worktreePath, ["rev-parse", "HEAD"]);
	if (!head.ok || !head.stdout) {
		return fail("Could not read the scratch worktree HEAD.");
	}
	return { ok: true, head: head.stdout, message: "Verified." };
}

/**
 * Move the branch to the verified rebase and refresh the checkout.
 *
 * The branch ref is updated first and the working tree is reset to the same commit,
 * with the user's uncommitted edits stashed and restored around it.
 */
export async function landBranchReconcileWorktree(options: {
	repoPath: string;
	baseRef: string;
	worktreePath: string;
}): Promise<RuntimeBranchReconcileWorktreeLandResponse> {
	const baseRef = options.baseRef.trim();
	const fail = (message: string, error?: string | null): RuntimeBranchReconcileWorktreeLandResponse => ({
		ok: false,
		baseRef,
		stashRef: null,
		message,
		...(error ? { error } : {}),
	});

	const checkoutPath = await findBranchCheckoutPath({ repoPath: options.repoPath, baseRef, excludePath: null });
	if (!checkoutPath) {
		return fail(`${baseRef} is not checked out locally, so there is nothing to update.`);
	}

	const remoteRef = `origin/${baseRef}`;
	const expectedLocalCommits = await readCommitCount(checkoutPath, `${remoteRef}..refs/heads/${baseRef}`);
	if (expectedLocalCommits === null) {
		return fail(`Could not read the local commits on ${baseRef}.`);
	}

	const verification = await verifyReconcileWorktree({
		worktreePath: options.worktreePath,
		remoteRef,
		expectedLocalCommits,
	});
	if (!verification.ok || !verification.head) {
		return fail(verification.message);
	}
	const head = verification.head;

	const result = await runGitWithStashedWorkTree({
		path: checkoutPath,
		operation: async () => {
			const update = await runGit(checkoutPath, ["update-ref", `refs/heads/${baseRef}`, head]);
			return update.ok ? await runGit(checkoutPath, ["reset", "--hard", head]) : update;
		},
	});

	switch (result.status) {
		case "stash-failed":
			return fail(`Could not stash your uncommitted changes in ${checkoutPath}; nothing was changed.`, result.error);
		case "stash-unreadable":
			return fail(
				`Stashed the changes in ${checkoutPath} but could not read the stash entry, so ${baseRef} was not updated.`,
			);
		case "operation-failed":
			return fail(
				`Could not move ${baseRef} onto the reconciled commits. The checkout was restored${
					result.stashRef ? `; your uncommitted changes are in stash ${result.stashRef}` : ""
				}.`,
				result.error,
			);
		case "reapply-conflicted":
			invalidateGitRepositoryInfo(options.repoPath);
			await removeReconcileWorktree({ repoPath: options.repoPath, baseRef, worktreePath: options.worktreePath });
			return {
				ok: false,
				baseRef,
				stashRef: result.stashRef,
				message: `Applied the reconciled commits to ${baseRef}, but your uncommitted changes conflict with them. They are preserved in stash ${result.stashRef}; resolve them with \`git stash apply ${result.stashRef}\`.`,
				...(result.error ? { error: result.error } : {}),
			};
		case "clean":
		case "restored":
			invalidateGitRepositoryInfo(options.repoPath);
			await removeReconcileWorktree({ repoPath: options.repoPath, baseRef, worktreePath: options.worktreePath });
			return {
				ok: true,
				baseRef,
				stashRef: null,
				message: `Rebased ${expectedLocalCommits} local commit(s) of ${baseRef} onto ${remoteRef}.`,
			};
	}
}
