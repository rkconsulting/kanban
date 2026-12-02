// The stash ladder used when uncommitted work really does collide with the
// incoming commit.
//
// Safety rules, in order of importance:
//   1. The stash entry is re-read by commit SHA, never as `stash@{0}`, so a
//      concurrent stash cannot make us restore the wrong entry.
//   2. `apply`, never `pop`. The entry survives every failure path.
//   3. If the re-apply conflicts, roll the tree back to the new tip and keep the
//      stash. The user's work is still there, named in the response.
//
// That combination is what makes "stash and fast-forward" safe to run without
// asking: there is no path where uncommitted work disappears.

import type { RuntimeBaseBranchSyncResponse } from "../core/api-contract";
import { invalidateGitRepositoryInfo } from "../state/workspace-state";
import { buildResponse, STASH_MESSAGE_PREFIX, type SyncState } from "./base-branch-sync-git";
import { runGit } from "./git-utils";

export async function fastForwardWithStash(options: {
	path: string;
	repoPath: string;
	remoteRef: string;
	state: SyncState;
}): Promise<RuntimeBaseBranchSyncResponse> {
	const { path, remoteRef, state } = options;

	const stashPush = await runGit(path, ["stash", "push", "--include-untracked", "-m", STASH_MESSAGE_PREFIX]);
	if (!stashPush.ok) {
		return buildResponse(
			state,
			"failed",
			`Could not stash your uncommitted changes in ${path}; nothing was changed.`,
			stashPush.error ?? undefined,
		);
	}

	const stashShaResult = await runGit(path, ["rev-parse", "--verify", "refs/stash"]);
	const stashSha = stashShaResult.ok ? stashShaResult.stdout.trim() : "";
	if (!stashSha) {
		return buildResponse(
			state,
			"failed",
			`Stashed the changes in ${path} but could not read the stash entry, so the fast-forward was skipped.`,
		);
	}

	const fastForward = await runGit(path, ["merge", "--ff-only", remoteRef]);
	if (!fastForward.ok) {
		const restore = await runGit(path, ["stash", "apply", stashSha]);
		return buildResponse(
			state,
			"failed",
			restore.ok
				? `Fast-forward of ${state.baseRef} failed; your uncommitted changes were restored.`
				: `Fast-forward of ${state.baseRef} failed and your changes could not be restored automatically. They are in stash ${stashSha}.`,
			fastForward.error ?? undefined,
		);
	}

	const reapply = await runGit(path, ["stash", "apply", stashSha]);
	if (!reapply.ok) {
		// Roll the half-applied tree back to the new tip. The stash entry is the
		// source of truth and survives, so nothing the user wrote is lost.
		await runGit(path, ["reset", "--hard", "HEAD"]);
		state.stashRef = stashSha;
		invalidateGitRepositoryInfo(options.repoPath);
		return buildResponse(
			state,
			"conflicted",
			`Updated ${state.baseRef} to origin, but your uncommitted changes conflict with it. They are preserved in stash ${stashSha}; resolve them with \`git stash apply ${stashSha}\`.`,
			reapply.error ?? undefined,
		);
	}

	const currentStash = await runGit(path, ["rev-parse", "--verify", "--quiet", "refs/stash"]);
	if (currentStash.ok && currentStash.stdout.trim() === stashSha) {
		await runGit(path, ["stash", "drop", "stash@{0}"]);
	}

	state.preservedLocalEdits = true;
	invalidateGitRepositoryInfo(options.repoPath);
	return buildResponse(
		state,
		"fast-forwarded-stashed",
		`Updated ${state.baseRef} to origin and re-applied your uncommitted changes.`,
	);
}
