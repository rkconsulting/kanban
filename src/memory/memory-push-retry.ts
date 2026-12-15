// How long Kanban keeps a failing memory push to itself.
//
// Pushing `.kanban/memory.md` is best effort: a race with a task land or a second Kanban instance
// is what the memory-only push exists for, and retrying quietly is exactly right for that. A push
// that keeps failing (a protected branch, an expired credential) is a different thing - the
// checkout then carries Kanban's own commit and every later land reports a divergence - so after a
// short run of failures the caller that reports the sync says so instead of staying silent.
//
// In memory on purpose: this is a notification throttle, not user state. A restart re-arms it,
// which is the correct behaviour for an attempt that is about to be made again anyway.
const MAX_SILENT_FAILURES = 3;

const failureCountByPath = new Map<string, number>();

export interface MemoryPushFailureStreak {
	/** Consecutive failed attempts, including this one. */
	failures: number;
	/** True from the attempt at which the failure stops being silent. */
	gaveUp: boolean;
}

/** Count a failed attempt against `path`. */
export function noteMemoryPushFailure(path: string): MemoryPushFailureStreak {
	const failures = (failureCountByPath.get(path) ?? 0) + 1;
	failureCountByPath.set(path, failures);
	return { failures, gaveUp: failures >= MAX_SILENT_FAILURES };
}

/**
 * Forget the streak. Called for every attempt that is not a failure, including a deliberate skip
 * (the memory is already on origin, or the checkout is not in a state to be moved): those are not
 * a broken push, so they must reset the count.
 */
export function clearMemoryPushFailures(path: string): void {
	failureCountByPath.delete(path);
}
