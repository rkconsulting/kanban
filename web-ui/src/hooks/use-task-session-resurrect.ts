// A task whose CLI agent process died (a Kanban restart, a crash, a cleaned-up worktree) must come
// back by itself, because a terminal session has to be a live process before it can be typed into.
// Selecting the card is the intent, so the card resurrects instead of asking the user to press a
// button: the runtime probes whether the session is still alive and, when it is not, rebuilds the
// worktree and reopens the agent where the card sits.
//
// Only agents without a cold-start-on-send fallback belong here. The native Cline chat reopens its
// persisted session on the first send, so a finished card is waiting for the *user* and must not be
// reopened merely because it was selected; the caller passes no `resurrect` for it.
import { useEffect, useRef } from "react";

/** Columns that hold a session worth reopening; every other column has nothing to revive. */
const RESURRECTABLE_COLUMNS = new Set(["in_progress", "review"]);

export interface UseTaskSessionResurrectInput {
	/** Task the detail view is showing. */
	taskId: string | null;
	/** Column the card sits in. */
	columnId: string | null;
	/** Reopens the session where the card is; resolves false when it could not. */
	resurrect: ((taskId: string) => Promise<boolean>) | undefined;
}

export function useTaskSessionResurrect({ taskId, columnId, resurrect }: UseTaskSessionResurrectInput): void {
	// One attempt per task per app run: a selection re-renders often and each attempt costs a
	// worktree ensure. A failed attempt is deliberately not remembered, so re-selecting retries.
	const attemptedTaskIdsRef = useRef<Set<string>>(new Set());
	const inFlightTaskIdsRef = useRef<Set<string>>(new Set());

	useEffect(() => {
		if (!taskId || !columnId || !resurrect) {
			return;
		}
		if (!RESURRECTABLE_COLUMNS.has(columnId)) {
			return;
		}
		if (attemptedTaskIdsRef.current.has(taskId) || inFlightTaskIdsRef.current.has(taskId)) {
			return;
		}
		inFlightTaskIdsRef.current.add(taskId);
		let cancelled = false;
		void resurrect(taskId)
			.then((settled) => {
				if (settled && !cancelled) {
					attemptedTaskIdsRef.current.add(taskId);
				}
			})
			.catch(() => false)
			.finally(() => {
				inFlightTaskIdsRef.current.delete(taskId);
			});
		return () => {
			cancelled = true;
		};
	}, [columnId, resurrect, taskId]);
}
