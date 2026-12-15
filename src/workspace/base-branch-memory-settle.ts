// Landing Kanban's own project-memory commits from inside a branch sync.
//
// A memory pass commits `.kanban/memory.md` in the user's checkout, and a push that lost a race with
// a task land leaves the checkout behind *and* ahead - a state a plain push can never leave. The
// ahead set is Kanban's own, so the sync lands it instead of reporting a divergence the user cannot
// act on; anything the user wrote is still reported, never moved.
//
// Retrying quietly is right for a race. A push that keeps failing (a protected branch, an expired
// credential) is not a race: after a short streak it is reported, because the checkout is then stuck
// carrying Kanban's commit and every later land would report the same divergence.
import type { RuntimeBaseBranchSyncResponse } from "../core/api-contract";
import { reportRuntimeWarning } from "../core/runtime-logger";
import { pushMemoryOnlyCommits } from "../memory/memory-only-push";
import { clearMemoryPushFailures, noteMemoryPushFailure } from "../memory/memory-push-retry";
import type { MemoryPushDeps } from "../memory/memory-push-settle";
import { invalidateGitRepositoryInfo } from "../state/workspace-state";
import { buildResponse, readAheadBehind, type SyncState } from "./base-branch-sync-git";

export interface MemorySettleOutcome {
	/** Set when the sync has its answer: `memory-settled`, or the give-up report. */
	response: RuntimeBaseBranchSyncResponse | null;
	/** True when the push failed, so a level checkout is still not "up to date". */
	failed: boolean;
}

export async function settleKanbanMemoryInCheckout(options: {
	checkoutPath: string;
	repoPath: string;
	baseRef: string;
	remoteRef: string;
	state: SyncState;
	deps?: MemoryPushDeps;
}): Promise<MemorySettleOutcome> {
	const { checkoutPath, remoteRef, state } = options;
	// The sync holds the base-branch lock; a file lock is not reentrant, so the push must not take it.
	const settled = await pushMemoryOnlyCommits({ path: checkoutPath, lock: false }, options.deps);
	if (settled.pushed || settled.settled) {
		// Origin holds the memory and the checkout sits on it: the branch is level again, which is
		// the whole point of settling it here.
		clearMemoryPushFailures(checkoutPath);
		invalidateGitRepositoryInfo(options.repoPath);
		const after = await readAheadBehind(checkoutPath, remoteRef);
		if (after) {
			state.aheadCount = after.ahead;
			state.behindCount = after.behind;
		}
		return {
			response: buildResponse(
				state,
				"memory-settled",
				`Settled Kanban's own project-memory commit(s) onto ${remoteRef} and pushed them.`,
			),
			failed: false,
		};
	}
	if (!settled.error) {
		clearMemoryPushFailures(checkoutPath);
		return { response: null, failed: false };
	}
	const streak = noteMemoryPushFailure(checkoutPath);
	if (!streak.gaveUp) {
		return { response: null, failed: true };
	}
	reportRuntimeWarning(
		`could not push Kanban's project memory to ${remoteRef} after ${streak.failures} attempts: ${settled.error}`,
	);
	return {
		response: buildResponse(
			state,
			"diverged",
			`Kanban's own project-memory commit(s) could not be pushed to ${remoteRef} after ${streak.failures} attempts (${settled.error}). ${options.baseRef} is left as it is; fix the push and Kanban will settle it.`,
			settled.error,
		),
		failed: true,
	};
}
