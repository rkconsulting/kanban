// The stash ladder used when uncommitted work is in the way of a git operation
// that moves the branch (fast-forward, rebase, merge).
//
// Safety rules, in order of importance:
//   1. The stash entry is re-read by commit SHA, never as `stash@{0}`, so a
//      concurrent stash cannot make us restore the wrong entry.
//   2. `apply`, never `pop`. The entry survives every failure path.
//   3. If the re-apply conflicts, roll the tree back to the new tip and keep the
//      stash. The user's work is still there, named in the result.
//
// That combination is what makes "stash and move the branch" safe to run without
// asking: there is no path where uncommitted work disappears.

import type { RuntimeBaseBranchSyncResponse } from "../core/api-contract";
import { invalidateGitRepositoryInfo } from "../state/workspace-state";
import { buildResponse, STASH_MESSAGE_PREFIX, type SyncState } from "./base-branch-sync-git";
import { type GitCommandResult, runGit } from "./git-utils";

export type StashedWorkTreeResult =
	/** Nothing was stashed (clean tree). */
	| { status: "clean" }
	/** The operation succeeded; uncommitted edits are back in the working tree. */
	| { status: "restored" }
	/** Could not stash, so nothing was run. */
	| { status: "stash-failed"; error?: string }
	/** Stashed the work but could not read the entry, so nothing was run. */
	| { status: "stash-unreadable" }
	/** The operation failed; uncommitted edits were put back (entry kept when present). */
	| { status: "operation-failed"; stashRef: string | null; error?: string }
	/** The operation succeeded but the edits could not be re-applied; stash kept. */
	| { status: "reapply-conflicted"; stashRef: string; error?: string };

/**
 * Run `operation` with a clean working tree by stashing first, then restore the
 * user's uncommitted work. Never drops the stash on a failure path.
 */
export async function runGitWithStashedWorkTree(options: {
	path: string;
	operation: () => Promise<GitCommandResult>;
}): Promise<StashedWorkTreeResult> {
	const { path, operation } = options;
	const status = await runGit(path, ["status", "--porcelain=v1", "--untracked-files=normal"]);
	if (status.ok && status.stdout.length === 0) {
		const result = await operation();
		return result.ok
			? { status: "clean" }
			: { status: "operation-failed", stashRef: null, ...(result.error ? { error: result.error } : {}) };
	}

	const stashPush = await runGit(path, ["stash", "push", "--include-untracked", "-m", STASH_MESSAGE_PREFIX]);
	if (!stashPush.ok) {
		return { status: "stash-failed", ...(stashPush.error ? { error: stashPush.error } : {}) };
	}

	const stashShaResult = await runGit(path, ["rev-parse", "--verify", "refs/stash"]);
	const stashSha = stashShaResult.ok ? stashShaResult.stdout.trim() : "";
	if (!stashSha) {
		return { status: "stash-unreadable" };
	}

	const result = await operation();
	if (!result.ok) {
		return await restoreAfterFailedOperation(path, stashSha, result.error);
	}

	return await reapplyStash(path, stashSha);
}

/** Put a stashed working tree back after the operation failed. */
async function restoreAfterFailedOperation(
	path: string,
	stashSha: string,
	error?: string | null,
): Promise<StashedWorkTreeResult> {
	const reapply = await runGit(path, ["stash", "apply", stashSha]);
	if (reapply.ok) {
		return { status: "operation-failed", stashRef: stashSha, ...(error ? { error } : {}) };
	}
	return await resetToTipAndKeepStash(path, stashSha, reapply.error);
}

/** Re-apply the stashed work on top of the new tip. */
async function reapplyStash(path: string, stashSha: string): Promise<StashedWorkTreeResult> {
	const reapply = await runGit(path, ["stash", "apply", stashSha]);
	if (!reapply.ok) {
		return await resetToTipAndKeepStash(path, stashSha, reapply.error);
	}

	const currentStash = await runGit(path, ["rev-parse", "--verify", "--quiet", "refs/stash"]);
	if (currentStash.ok && currentStash.stdout.trim() === stashSha) {
		await runGit(path, ["stash", "drop", "stash@{0}"]);
	}
	return { status: "restored" };
}

/**
 * Roll the half-applied tree back to the new tip. The stash entry is the source of
 * truth and survives, so nothing the user wrote is lost.
 */
async function resetToTipAndKeepStash(
	path: string,
	stashSha: string,
	error?: string | null,
): Promise<StashedWorkTreeResult> {
	await runGit(path, ["reset", "--hard", "HEAD"]);
	return { status: "reapply-conflicted", stashRef: stashSha, ...(error ? { error } : {}) };
}

/**
 * Fast-forward through the stash ladder, with responses shaped for
 * `syncBaseBranchCheckout`.
 */
export async function fastForwardWithStash(options: {
	path: string;
	repoPath: string;
	remoteRef: string;
	state: SyncState;
}): Promise<RuntimeBaseBranchSyncResponse> {
	const { path, remoteRef, state } = options;

	const result = await runGitWithStashedWorkTree({
		path,
		operation: () => runGit(path, ["merge", "--ff-only", remoteRef]),
	});

	switch (result.status) {
		case "stash-failed":
			return buildResponse(
				state,
				"failed",
				`Could not stash your uncommitted changes in ${path}; nothing was changed.`,
				result.error,
			);
		case "stash-unreadable":
			return buildResponse(
				state,
				"failed",
				`Stashed the changes in ${path} but could not read the stash entry, so the fast-forward was skipped.`,
			);
		case "operation-failed":
			return buildResponse(
				state,
				"failed",
				result.stashRef
					? `Fast-forward of ${state.baseRef} failed; your uncommitted changes were restored.`
					: `Fast-forward of ${state.baseRef} failed; the local checkout was left untouched.`,
				result.error,
			);
		case "reapply-conflicted":
			state.stashRef = result.stashRef;
			invalidateGitRepositoryInfo(options.repoPath);
			return buildResponse(
				state,
				"conflicted",
				`Updated ${state.baseRef} to origin, but your uncommitted changes conflict with it. They are preserved in stash ${result.stashRef}; resolve them with \`git stash apply ${result.stashRef}\`.`,
				result.error,
			);
		case "clean":
			invalidateGitRepositoryInfo(options.repoPath);
			return buildResponse(state, "fast-forwarded", `Updated ${state.baseRef} to origin.`);
		case "restored":
			state.preservedLocalEdits = true;
			invalidateGitRepositoryInfo(options.repoPath);
			return buildResponse(
				state,
				"fast-forwarded-stashed",
				`Updated ${state.baseRef} to origin and re-applied your uncommitted changes.`,
			);
	}
}
