// Fast-forward the user's local checkout of a task base branch after a task
// agent pushed its commit to origin.
//
// Two independent axes decide what is safe, and conflating them is what makes
// this look harder than it is:
//
//   1. History. `ahead` counts local commits that are not on origin. This is the
//      only thing that can make a fast-forward impossible.
//   2. Working tree. Uncommitted edits can collide with the incoming commit.
//      They never require a rebase - they are a checkout problem, not a history
//      problem - and git's own pre-flight refuses without touching anything when
//      they do collide, so the plain fast-forward attempt is always safe first.
//
// Only a real collision falls back to the stash ladder in
// `base-branch-sync-stash.ts`, which can never lose uncommitted work.
//
// The one history move this sync may make on its own is settling Kanban's own project-memory
// commits: when every local commit origin does not have is memory, the sync lands it instead of
// reporting a divergence. Anything the user wrote is still never moved - it is reported.

import type { RuntimeBaseBranchSyncResponse } from "../core/api-contract";
import { isLockBusyError, lockedFileSystem } from "../fs/locked-file-system";
import { isMemoryOnlyAhead } from "../memory/memory-path-scope";
import type { MemoryPushDeps } from "../memory/memory-push-settle";
import { describeMemoryPushSkip } from "../memory/memory-push-skip";
import { invalidateGitRepositoryInfo } from "../state/workspace-state";
import { settleKanbanMemoryInCheckout } from "./base-branch-memory-settle";
import {
	buildResponse,
	findBranchCheckoutPath,
	getSyncLock,
	hasDirtyWorkTree,
	MERGE_OVERWRITE_ERROR_PATTERNS,
	matchesAnyPattern,
	NOT_FAST_FORWARD_ERROR_PATTERN,
	readAheadBehind,
	type SyncState,
} from "./base-branch-sync-git";
import { fastForwardWithStash } from "./base-branch-sync-stash";
import { runGit } from "./git-utils";
import { describeMemoryCarry, runWithMemoryCarried } from "./memory-safe-checkout";

/**
 * Fast-forward the local checkout of `baseRef` to `origin/<baseRef>`.
 *
 * Never rewrites the user's commits and never leaves the checkout in a state that loses
 * uncommitted work: a conflicting re-apply keeps the stash and reports it.
 */
export async function syncBaseBranchCheckout(options: {
	repoPath: string;
	baseRef: string;
	/** Task worktree to ignore, so a task never syncs its own checkout. */
	excludePath?: string | null;
	/** Injectable so tests settle memory without a model. */
	deps?: MemoryPushDeps;
}): Promise<RuntimeBaseBranchSyncResponse> {
	const repoPath = options.repoPath.trim();
	const baseRef = options.baseRef.trim();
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
		return buildResponse(state, "failed", "A repository path is required.", "Invalid sync request.");
	}

	if (!baseRef) {
		// Detached or unpushed workspace: there is no branch checkout to keep current.
		return buildResponse(
			state,
			"not-checked-out",
			"No branch is checked out in this project, so there is nothing to sync.",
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
				`${baseRef} is not checked out locally, so there is nothing to update.`,
			);
		}
		state.path = checkoutPath;

		const syncUnderLock = async (): Promise<RuntimeBaseBranchSyncResponse> => {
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

			const remoteExists = await runGit(checkoutPath, ["rev-parse", "--verify", "--quiet", remoteRef]);
			if (!remoteExists.ok) {
				return buildResponse(
					state,
					"up-to-date",
					`origin/${baseRef} does not exist yet, so there is nothing to fast-forward to.`,
				);
			}

			const counts = await readAheadBehind(checkoutPath, remoteRef);
			if (!counts) {
				return buildResponse(state, "failed", `Could not compare ${remoteRef} with the local ${baseRef}.`);
			}
			state.aheadCount = counts.ahead;
			state.behindCount = counts.behind;

			// A checkout that is level with origin but still carries an unpushed memory commit is
			// not "up to date" in the one sense the caller cares about: Kanban owes origin a push.
			let memoryPushFailed = false;
			if (counts.ahead > 0) {
				// A divergence made only of Kanban's own memory commits can be rebased without
				// asking, so the answer travels with the report.
				state.memoryOnly = await isMemoryOnlyAhead(checkoutPath, remoteRef);
				if (state.memoryOnly) {
					const settled = await settleKanbanMemoryInCheckout({
						checkoutPath,
						repoPath,
						baseRef,
						remoteRef,
						state,
						...(options.deps ? { deps: options.deps } : {}),
					});
					if (settled.response) {
						return settled.response;
					}
					memoryPushFailed = settled.failed;
					state.memorySettleSkipped = settled.skipped;
				}
			}

			if (counts.behind === 0 && !memoryPushFailed) {
				return buildResponse(state, "up-to-date", `${baseRef} is already up to date with origin.`);
			}

			if (counts.ahead > 0) {
				// Name what blocked Kanban's own memory commit: without it this reads as a plain
				// divergence the user has to resolve by hand, and the real blocker is invisible.
				const blocked = state.memorySettleSkipped
					? ` Kanban could not settle its own memory commit: ${describeMemoryPushSkip(state.memorySettleSkipped)}.`
					: "";
				return buildResponse(
					state,
					"diverged",
					`${baseRef} has ${counts.ahead} local commit(s) that are not on origin, so it cannot be fast-forwarded. Left untouched - rebase or merge it by hand.${blocked}`,
				);
			}

			// Safe first attempt: git refuses without writing anything when the local
			// edits are in the way, and succeeds while keeping them when they are not.
			const isDirty = await hasDirtyWorkTree(checkoutPath);
			const fastForward = await runGit(checkoutPath, ["merge", "--ff-only", remoteRef]);
			if (fastForward.ok) {
				state.preservedLocalEdits = isDirty;
				invalidateGitRepositoryInfo(repoPath);
				return buildResponse(
					state,
					"fast-forwarded",
					isDirty
						? `Updated ${baseRef} to origin and kept your uncommitted changes.`
						: `Updated ${baseRef} to origin.`,
				);
			}

			const failureOutput = `${fastForward.stderr}\n${fastForward.stdout}`;
			if (matchesAnyPattern(failureOutput, [NOT_FAST_FORWARD_ERROR_PATTERN])) {
				return buildResponse(
					state,
					"diverged",
					`${baseRef} cannot be fast-forwarded onto origin. Left untouched - rebase or merge it by hand.`,
					fastForward.error ?? undefined,
				);
			}

			if (!isDirty || !matchesAnyPattern(failureOutput, MERGE_OVERWRITE_ERROR_PATTERNS)) {
				return buildResponse(
					state,
					"failed",
					`Could not fast-forward ${baseRef}; the local checkout was left untouched.`,
					fastForward.error ?? undefined,
				);
			}

			return await fastForwardWithStash({
				path: checkoutPath,
				repoPath,
				remoteRef,
				state,
			});
		};

		return await lockedFileSystem.withLock(await getSyncLock(repoPath), async () => {
			const carried = await runWithMemoryCarried({ checkoutPath, operation: syncUnderLock });
			return carried.memory
				? { ...carried.result, message: `${carried.result.message}${describeMemoryCarry(carried.memory)}` }
				: carried.result;
		});
	} catch (error) {
		// Another Kanban operation (a memory commit or push, a second sync) is moving this checkout.
		// Nothing was attempted and nothing is wrong - reporting `failed` here is what put "Could not
		// sync main. Lock file is already being held" on every land that finished during a memory pass.
		if (isLockBusyError(error)) {
			return buildResponse(
				state,
				"lock-busy",
				`Another Kanban operation is moving ${baseRef}; the next sync will fast-forward it.`,
			);
		}
		const message = error instanceof Error ? error.message : String(error);
		return buildResponse(state, "failed", `Could not sync ${baseRef}. ${message}`, message);
	}
}
