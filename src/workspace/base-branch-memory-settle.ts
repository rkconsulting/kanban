// Landing Kanban's own project-memory commits from inside a branch sync.
//
// A memory pass commits `.kanban/memory.md` in the user's checkout, and a push that lost a race with
// a task land leaves the checkout behind *and* ahead - a state a plain push can never leave. The
// ahead set is Kanban's own, so the sync lands it instead of reporting a divergence the user cannot
// act on; anything the user wrote is still reported, never moved.
//
// Every refusal here names its gate. "Kanban could not settle its own memory" used to be a skip
// with no reason, so the sync printed a bare "local commits that are not on origin" and the streak
// below was reset - which is why a checkout that could never be settled was silent forever.
//
// Retrying quietly is right for a race. A refusal that will not fix itself (a dirty checkout, a
// protected branch, an expired credential) is not a race: after a short streak it is reported.
import type { RuntimeBaseBranchSyncResponse } from "../core/api-contract";
import { reportRuntimeWarning } from "../core/runtime-logger";
import { pushMemoryOnlyCommits } from "../memory/memory-only-push";
import { clearMemoryPushFailures, noteMemoryPushFailure } from "../memory/memory-push-retry";
import type { MemoryPushDeps } from "../memory/memory-push-settle";
import { describeMemoryPushSkip, isStuckMemoryPushSkip, type MemoryPushSkipReason } from "../memory/memory-push-skip";
import { invalidateGitRepositoryInfo } from "../state/workspace-state";
import { buildResponse, readAheadBehind, type SyncState } from "./base-branch-sync-git";

export interface MemorySettleOutcome {
	/** Set when the sync has its answer: `memory-settled`, or the report after the streak gave up. */
	response: RuntimeBaseBranchSyncResponse | null;
	/** True when the sync must not call a level checkout "up to date". */
	failed: boolean;
	/** Why the memory was not settled, so the sync's own message can name it. */
	skipped: MemoryPushSkipReason | null;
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
		invalidateGitRepositoryInfo(options.repoPath);
		const after = await readAheadBehind(checkoutPath, remoteRef);
		if (after) {
			state.aheadCount = after.ahead;
			state.behindCount = after.behind;
		}
		if (settled.skipped === null) {
			// Origin holds the memory and the checkout sits on it: the branch is level again, which
			// is the whole point of settling it here.
			clearMemoryPushFailures(checkoutPath);
			return {
				response: buildResponse(
					state,
					"memory-settled",
					`Settled Kanban's own project-memory commit(s) onto ${remoteRef} and pushed them.`,
				),
				failed: false,
				skipped: null,
			};
		}
		// Origin has it, the checkout does not: say exactly that instead of a bare divergence. The
		// next sync moves it as soon as the checkout is clean enough to move.
		const reason = settled.skipped;
		const streak = noteMemoryPushFailure(checkoutPath);
		if (streak.gaveUp) {
			reportRuntimeWarning(`could not move the checkout onto ${remoteRef}: ${describeMemoryPushSkip(reason)}`);
		}
		return {
			response: buildResponse(
				state,
				"diverged",
				`Pushed Kanban's project memory to ${remoteRef}, but the local checkout was not moved onto it: ${describeMemoryPushSkip(reason)}. The next sync will move it once that is resolved.`,
			),
			failed: true,
			skipped: reason,
		};
	}

	const reason = settled.skipped;
	if (!reason || !isStuckMemoryPushSkip(reason)) {
		// Nothing to push, or a race Kanban will retry into: not a failure, and no noise.
		clearMemoryPushFailures(checkoutPath);
		return { response: null, failed: false, skipped: reason };
	}
	const streak = noteMemoryPushFailure(checkoutPath);
	if (!streak.gaveUp) {
		return { response: null, failed: true, skipped: reason };
	}
	reportRuntimeWarning(
		`could not settle Kanban's project memory on ${remoteRef} after ${streak.failures} attempts: ${describeMemoryPushSkip(reason)}`,
	);
	return {
		response: buildResponse(
			state,
			"diverged",
			`Kanban's own project-memory commit(s) could not be settled on ${remoteRef} after ${streak.failures} attempts: ${describeMemoryPushSkip(reason)}. ${options.baseRef} is left as it is; Kanban will settle it once that is resolved.`,
			settled.error ?? undefined,
		),
		failed: true,
		skipped: reason,
	};
}
