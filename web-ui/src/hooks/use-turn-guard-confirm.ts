// The one confirmation path for the turn guard, shared by the auto-opened dialog and the row above
// the composer.
//
// There must be exactly one: the dialog could be dismissed and then never reopened, so a card whose
// guard had fired looked locked forever unless the same action was reachable from the card itself.
// The action is two calls in a fixed order — raise the allowance, then send the ordinary Continue
// prompt — and it lives here so both surfaces do exactly that.
import { useCallback, useRef, useState } from "react";

import { showAppToast } from "@/components/app-toaster";
import { confirmTaskGuard, sendTaskMessage } from "@/runtime/turn-guard-query";
import { formatCostUsdDetailed } from "@/utils/format-usage";
import { INTERRUPTED_TURN_CONTINUE_PROMPT } from "@/utils/task-session-continue";

export interface UseTurnGuardConfirmResult {
	/** The task whose confirmation is in flight, so only its own buttons show the busy state. */
	confirmingTaskId: string | null;
	confirm: (taskId: string) => Promise<void>;
}

export function useTurnGuardConfirm(workspaceId: string | null): UseTurnGuardConfirmResult {
	const [confirmingTaskId, setConfirmingTaskId] = useState<string | null>(null);
	// A ref, not the state, so a double click cannot start the same confirmation twice while the
	// first one is awaiting the runtime.
	const inFlightRef = useRef<string | null>(null);

	const confirm = useCallback(
		async (taskId: string) => {
			if (inFlightRef.current === taskId) {
				return;
			}
			inFlightRef.current = taskId;
			setConfirmingTaskId(taskId);
			try {
				const result = await confirmTaskGuard(workspaceId, taskId);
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
				const sent = await sendTaskMessage(workspaceId, taskId, INTERRUPTED_TURN_CONTINUE_PROMPT);
				if (!sent.ok) {
					showAppToast({
						intent: "danger",
						message: sent.error ?? "The guard allowed more work, but the task could not be resumed.",
						timeout: 7000,
					});
				}
			} finally {
				inFlightRef.current = null;
				setConfirmingTaskId(null);
			}
		},
		[workspaceId],
	);

	return { confirmingTaskId, confirm };
}
