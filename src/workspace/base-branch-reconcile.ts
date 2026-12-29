// Reconciliation of a diverged base-branch checkout.
//
// A fast-forward cannot help once the local branch carries commits of its own.
// Rebase (the default) keeps history linear; merge exists only as an explicit
// alternative. This module is the only place allowed to move local commits, and it
// has exactly two callers: the explicit `workspace.reconcileBaseBranch` mutation, and
// the autosync ladder (`base-branch-autosync.ts`) - which by default only ever reaches
// it for a divergence whose commits are all Kanban's own project memory. The plain sync
// in `base-branch-sync.ts` must never call it.
//
// A rebase that conflicts is aborted before the stash is put back, so a failed
// reconciliation always leaves the checkout exactly as it was found.

import { existsSync } from "node:fs";
import { isAbsolute, join } from "node:path";

import type { RuntimeBaseBranchReconcileStrategy, RuntimeBaseBranchSyncResponse } from "../core/api-contract";
import { lockedFileSystem } from "../fs/locked-file-system";
import { pushMemoryOnlyCommits } from "../memory/memory-only-push";
import { isMemoryOnlyAhead } from "../memory/memory-path-scope";
import { invalidateGitRepositoryInfo } from "../state/workspace-state";
import {
	buildResponse,
	findBranchCheckoutPath,
	getSyncLock,
	readAheadBehind,
	type SyncState,
} from "./base-branch-sync-git";
import { runGitWithStashedWorkTree } from "./base-branch-sync-stash";
import { runGit } from "./git-utils";
import { describeMemoryCarry, runWithMemoryCarried } from "./memory-safe-checkout";

/** Marker file -> label of the operation it proves is still running. */
const IN_PROGRESS_MARKERS: ReadonlyArray<readonly [string, string]> = [
	["MERGE_HEAD", "merge"],
	["CHERRY_PICK_HEAD", "cherry-pick"],
	["REVERT_HEAD", "revert"],
	["rebase-merge", "rebase"],
	["rebase-apply", "rebase"],
];

/** Name of the operation git is in the middle of, if any. */
export async function readInProgressGitOperation(path: string): Promise<string | null> {
	for (const [marker, label] of IN_PROGRESS_MARKERS) {
		const result = await runGit(path, ["rev-parse", "--git-path", marker]);
		if (!result.ok || !result.stdout) {
			continue;
		}
		const candidate = isAbsolute(result.stdout) ? result.stdout : join(path, result.stdout);
		if (existsSync(candidate)) {
			return label;
		}
	}
	return null;
}

/**
 * Rebase (or merge) the local checkout of `baseRef` onto `origin/<baseRef>`.
 *
 * Moves local commits, which the plain sync never does: the callers are the explicit reconcile
 * action and the autosync ladder, and the ladder only takes this step for Kanban's own memory
 * divergence unless the user turned on `autoRebaseDivergedBranch`.
 */
export async function reconcileBaseBranchDivergence(options: {
	repoPath: string;
	baseRef: string;
	strategy?: RuntimeBaseBranchReconcileStrategy;
	/** Task worktree to ignore, so a task never reconciles its own checkout. */
	excludePath?: string | null;
}): Promise<RuntimeBaseBranchSyncResponse> {
	const repoPath = options.repoPath.trim();
	const baseRef = options.baseRef.trim();
	const strategy = options.strategy ?? "rebase";
	const state: SyncState = {
		baseRef,
		path: null,
		branch: baseRef || null,
		aheadCount: 0,
		behindCount: 0,
		preservedLocalEdits: false,
		stashRef: null,
		memoryOnly: false,
		memorySettleSkipped: null,
	};

	if (!repoPath) {
		return buildResponse(state, "failed", "A repository path is required.", "Invalid reconcile request.");
	}

	if (!baseRef) {
		return buildResponse(
			state,
			"not-checked-out",
			"No branch is checked out in this project, so there is nothing to reconcile.",
		);
	}

	try {
		const checkoutPath = await findBranchCheckoutPath({
			repoPath,
			baseRef,
			excludePath: options.excludePath ?? null,
		});
		if (!checkoutPath) {
			return buildResponse(
				state,
				"not-checked-out",
				`${baseRef} is not checked out locally, so there is nothing to reconcile.`,
			);
		}
		state.path = checkoutPath;

		const reconcileUnderLock = async (): Promise<RuntimeBaseBranchSyncResponse> => {
			const inProgress = await readInProgressGitOperation(checkoutPath);
			if (inProgress) {
				return buildResponse(
					state,
					"reconcile-blocked",
					`${baseRef} has a ${inProgress} in progress. Finish or abort it before reconciling.`,
				);
			}

			const remoteRef = `origin/${baseRef}`;
			const fetchResult = await runGit(checkoutPath, ["fetch", "origin", baseRef]);
			if (!fetchResult.ok) {
				return buildResponse(
					state,
					"failed",
					`Could not fetch ${baseRef} from origin; the local checkout was left untouched.`,
					fetchResult.error ?? undefined,
				);
			}

			const counts = await readAheadBehind(checkoutPath, remoteRef);
			if (!counts) {
				return buildResponse(state, "failed", `Could not compare ${remoteRef} with the local ${baseRef}.`);
			}
			state.aheadCount = counts.ahead;
			state.behindCount = counts.behind;

			state.memoryOnly = await isMemoryOnlyAhead(checkoutPath, remoteRef);
			if (counts.ahead === 0) {
				return buildResponse(
					state,
					"up-to-date",
					`${baseRef} has no local commits of its own, so there is nothing to reconcile.`,
				);
			}
			if (counts.behind === 0) {
				return buildResponse(state, "up-to-date", `${baseRef} is already up to date with origin.`);
			}

			const result = await runGitWithStashedWorkTree({
				path: checkoutPath,
				operation: () => runReconcileOperation(checkoutPath, remoteRef, strategy),
			});

			switch (result.status) {
				case "stash-failed":
					return buildResponse(
						state,
						"failed",
						`Could not stash your uncommitted changes in ${checkoutPath}; nothing was changed.`,
						result.error,
					);
				case "stash-unreadable":
					return buildResponse(
						state,
						"failed",
						`Stashed the changes in ${checkoutPath} but could not read the stash entry, so nothing was reconciled.`,
					);
				case "operation-failed":
					return buildResponse(
						state,
						"reconcile-conflicted",
						`${baseRef} could not be ${
							strategy === "merge" ? "merged with" : "rebased onto"
						} origin. The checkout was restored and left untouched${
							result.stashRef ? `; your uncommitted changes are in stash ${result.stashRef}` : ""
						}.`,
						result.error,
					);
				case "reapply-conflicted":
					state.stashRef = result.stashRef;
					invalidateGitRepositoryInfo(repoPath);
					return buildResponse(
						state,
						"conflicted",
						`Reconciled ${baseRef}, but your uncommitted changes conflict with the result. They are preserved in stash ${result.stashRef}; resolve them with \`git stash apply ${result.stashRef}\`.`,
						result.error,
					);
				case "clean":
				case "restored": {
					state.preservedLocalEdits = result.status === "restored";
					invalidateGitRepositoryInfo(repoPath);
					// A memory-only divergence is Kanban's own bookkeeping, so landing it is part
					// of resolving it: rebasing it and stopping there leaves the checkout ahead of
					// origin again, which is what made every later land report a divergence.
					const memoryPush = state.memoryOnly
						? await pushMemoryOnlyCommits({ path: checkoutPath, lock: false })
						: null;
					const pushedNote =
						memoryPush && (memoryPush.pushed || memoryPush.settled) ? " and pushed its project memory" : "";
					return buildResponse(
						state,
						strategy === "merge" ? "reconciled-merge" : "reconciled-rebase",
						strategy === "merge"
							? `Merged origin/${baseRef} into ${baseRef}${pushedNote}.`
							: `Rebased ${counts.ahead} local commit(s) onto ${remoteRef}${pushedNote}.`,
					);
				}
			}
		};

		return await lockedFileSystem.withLock(await getSyncLock(repoPath), async () => {
			const carried = await runWithMemoryCarried({ checkoutPath, operation: reconcileUnderLock });
			return carried.memory
				? { ...carried.result, message: `${carried.result.message}${describeMemoryCarry(carried.memory)}` }
				: carried.result;
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return buildResponse(state, "failed", `Could not reconcile ${baseRef}. ${message}`, message);
	}
}

/**
 * Run the history-moving command and unwind it when git stops on a conflict, so a
 * failed reconciliation never leaves a half-finished rebase or merge behind.
 */
async function runReconcileOperation(
	checkoutPath: string,
	remoteRef: string,
	strategy: RuntimeBaseBranchReconcileStrategy,
) {
	const args = strategy === "merge" ? ["merge", "--no-edit", remoteRef] : ["rebase", remoteRef];
	const result = await runGit(checkoutPath, args);
	if (result.ok) {
		return result;
	}
	await runGit(checkoutPath, strategy === "merge" ? ["merge", "--abort"] : ["rebase", "--abort"]);
	return result;
}
