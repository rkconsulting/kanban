// Why Kanban's own memory commit could not be landed.
//
// The landing has many gates and every one of them used to return `error: null`, so a checkout
// that could never be settled looked exactly like a checkout with nothing to do: the sync fell
// through to its generic "local commits that are not on origin" report, the failure streak was
// cleared, and nothing in the UI said anything. A refusal now always names the gate that made it.
//
// "Stuck" is the half of the list that will not fix itself: a lock held by another operation or a
// branch the user has work on is not a failure, everything else is a checkout Kanban cannot move
// until somebody changes something - which is what the retry streak reports once.
import type { RuntimeMemoryPushSkipReason } from "../core/api-contract";

/** The contract owns the list, so the wording below cannot drift from what crosses tRPC. */
export type MemoryPushSkipReason = RuntimeMemoryPushSkipReason;

export interface MemoryOnlyPushResult {
	pushed: boolean;
	/** True when the local checkout now sits on the memory commit Kanban landed. */
	settled: boolean;
	/** True when the pushed commit replaced origin's own memory-only tip. */
	squashed: boolean;
	baseRef: string | null;
	commit: string | null;
	error: string | null;
	/** Which gate declined the landing, so a stuck checkout is never silent. */
	skipped: MemoryPushSkipReason | null;
}

/** Nothing was pushed: either there was nothing to push, or the checkout was not in a state to move. */
export function skippedMemoryPush(
	baseRef: string | null,
	reason: MemoryPushSkipReason,
	error: string | null = null,
): MemoryOnlyPushResult {
	return { pushed: false, settled: false, squashed: false, baseRef, commit: null, error, skipped: reason };
}

const SKIP_DESCRIPTIONS: Record<MemoryPushSkipReason, string> = {
	no_base_ref: "this checkout is not on a branch that tracks a remote",
	unmerged_index: "the checkout has unresolved conflicts",
	nothing_ahead: "there is no memory commit to push",
	user_work_ahead: "the local commits ahead of origin are the user's own work",
	fetch_failed: "origin could not be fetched",
	no_remote: "the branch has no origin counterpart yet",
	user_changes_in_checkout: "the checkout has uncommitted changes of its own",
	memory_missing: "the memory file could not be read from the checkout",
	merge_empty: "merging the two memory versions produced nothing usable",
	commit_failed: "the memory commit could not be created",
	push_rejected: "the push to origin was rejected",
	checkout_not_on_branch: "the branch is not checked out in this directory",
	checkout_dirty: "the local checkout has uncommitted changes Kanban will not move over",
	checkout_not_moved: "the local checkout could not be moved onto the pushed commit",
	origin_moved: "origin moved while the memory was being merged",
	lock_busy: "another Kanban operation is holding this repository",
	error: "an unexpected error occurred",
};

export function describeMemoryPushSkip(reason: MemoryPushSkipReason): string {
	return SKIP_DESCRIPTIONS[reason];
}

/**
 * Whether a refusal is a state the user has to change rather than a race Kanban will retry into.
 * Only these count toward the give-up streak - a busy lock is not a broken checkout.
 */
const TRANSIENT_SKIPS: ReadonlySet<MemoryPushSkipReason> = new Set([
	"nothing_ahead",
	"user_work_ahead",
	"lock_busy",
	"no_base_ref",
]);

export function isStuckMemoryPushSkip(reason: MemoryPushSkipReason): boolean {
	return !TRANSIENT_SKIPS.has(reason);
}
