// Watches the active workspace's session summaries for a turn guard that is waiting for an answer.
//
// The pending state lives on the runtime's summary, so there is nothing to poll and nothing to keep
// in this hook: a guard stop arrives as the next `task_sessions_updated` frame. This hook decides
// only *which* question the dialog auto-opens for; the answer itself lives in
// `use-turn-guard-confirm`, because the card's own confirmation row asks it too.
//
// "Stop here" is a dismissal of *this* question (keyed by its `at`), never of the feature. It
// silences the auto-open dialog until the user comes back to the card — selecting the guarded task
// again re-asks — and the row above the composer is always there in the meantime, so a dismissed
// dialog can never leave the task looking locked with no way to confirm.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import type { RuntimeTaskGuardPending, RuntimeTaskSessionSummary } from "@/runtime/types";

export interface PendingGuardEntry {
	taskId: string;
	guard: RuntimeTaskGuardPending;
}

export interface UsePendingGuardResult {
	pending: PendingGuardEntry | null;
	dismiss: () => void;
}

function findPendingGuard(sessions: Record<string, RuntimeTaskSessionSummary>): PendingGuardEntry | null {
	let found: PendingGuardEntry | null = null;
	for (const [taskId, summary] of Object.entries(sessions)) {
		const pending = summary.pendingGuard ?? null;
		if (!pending) {
			continue;
		}
		// Newest question wins, so two guarded tasks cannot fight over one dialog.
		if (!found || pending.at > found.guard.at) {
			found = { taskId, guard: pending };
		}
	}
	return found;
}

export function usePendingGuard(input: {
	workspaceId: string | null;
	sessions: Record<string, RuntimeTaskSessionSummary>;
	/** The card on screen: switching cards (or projects) re-opens the dialog for a guarded one. */
	selectedTaskId: string | null;
}): UsePendingGuardResult {
	const { selectedTaskId, sessions } = input;
	const [dismissed, setDismissed] = useState<{ taskId: string; at: number } | null>(null);

	// A dismissal belongs to the moment it was made: it silences the dialog for this question while
	// the user stays where they are. Changing the selected card clears it, so coming back to the
	// guarded card (from another card or another project) asks again — the composer row answers the
	// question in the meantime.
	const previousSelectedTaskIdRef = useRef(selectedTaskId);
	useEffect(() => {
		if (previousSelectedTaskIdRef.current === selectedTaskId) {
			return;
		}
		previousSelectedTaskIdRef.current = selectedTaskId;
		setDismissed(null);
	}, [selectedTaskId]);

	const candidate = useMemo(() => findPendingGuard(sessions), [sessions]);
	const dismissedNow =
		dismissed !== null && dismissed.taskId === candidate?.taskId && dismissed.at === candidate?.guard.at;
	const pending = candidate && !dismissedNow ? candidate : null;

	const dismiss = useCallback(() => {
		if (!candidate) {
			return;
		}
		setDismissed({ taskId: candidate.taskId, at: candidate.guard.at });
	}, [candidate]);

	return { pending, dismiss };
}
