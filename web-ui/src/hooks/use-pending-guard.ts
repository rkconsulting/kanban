// Watches the active workspace's session summaries for a turn guard that is waiting for an answer.
//
// The pending state lives on the runtime's summary, so there is nothing to poll and nothing to keep
// in this hook: a guard stop arrives as the next `task_sessions_updated` frame. "Stop here" is a
// dismissal of *this* question (keyed by its `at`), never of the feature — the next send or Continue
// asks again, which is what makes a dismissed dialog recoverable.
import { useCallback, useMemo, useState } from "react";

import { showAppToast } from "@/components/app-toaster";
import { confirmTaskGuard, sendTaskMessage } from "@/runtime/turn-guard-query";
import type { RuntimeTaskGuardPending, RuntimeTaskSessionSummary } from "@/runtime/types";
import { formatCostUsdDetailed } from "@/utils/format-usage";
import { INTERRUPTED_TURN_CONTINUE_PROMPT } from "@/utils/task-session-continue";

export interface PendingGuardEntry {
	taskId: string;
	guard: RuntimeTaskGuardPending;
}

export interface UsePendingGuardResult {
	pending: PendingGuardEntry | null;
	isConfirming: boolean;
	confirm: () => Promise<void>;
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
}): UsePendingGuardResult {
	const { workspaceId, sessions } = input;
	const [isConfirming, setIsConfirming] = useState(false);
	const [dismissed, setDismissed] = useState<{ taskId: string; at: number } | null>(null);

	const candidate = useMemo(() => findPendingGuard(sessions), [sessions]);
	const pending =
		candidate && !(dismissed && dismissed.taskId === candidate.taskId && dismissed.at === candidate.guard.at)
			? candidate
			: null;

	const dismiss = useCallback(() => {
		if (!candidate) {
			return;
		}
		setDismissed({ taskId: candidate.taskId, at: candidate.guard.at });
	}, [candidate]);

	const confirm = useCallback(async () => {
		const current = candidate;
		if (!current || isConfirming) {
			return;
		}
		setIsConfirming(true);
		try {
			const result = await confirmTaskGuard(workspaceId, current.taskId);
			if (!result.ok) {
				showAppToast({
					intent: "danger",
					message: result.error ?? "The task has no pending confirmation.",
					timeout: 7000,
				});
				return;
			}
			showAppToast({
				intent: "success",
				message:
					result.grantedLimitUsd !== null
						? `Approved spending up to ${formatCostUsdDetailed(result.grantedLimitUsd)}. Resuming…`
						: "Approved. Resuming…",
			});
			const sent = await sendTaskMessage(workspaceId, current.taskId, INTERRUPTED_TURN_CONTINUE_PROMPT);
			if (!sent.ok) {
				showAppToast({
					intent: "danger",
					message: sent.error ?? "The guard allowed more work, but the task could not be resumed.",
					timeout: 7000,
				});
			}
		} finally {
			setIsConfirming(false);
		}
	}, [candidate, isConfirming, workspaceId]);

	return { pending, isConfirming, confirm, dismiss };
}
