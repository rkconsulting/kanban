// "Compact now": the manual counterpart to the runtime's own context compaction.
//
// Automatic compaction answers to the measured prompt size, but it can still be wrong (a provider
// whose real limit is lower than the catalog says, a turn that grew faster than any guard could
// see). Once the meter is warm the user gets one click to drop the older history themselves — and
// the button stays out of the way entirely while there is nothing to worry about.
import { Minimize2 } from "lucide-react";
import { useState } from "react";

import { notifyError, showAppToast } from "@/components/app-toaster";
import { resolveContextUtilization } from "@/components/detail-panels/cline-context-usage-meter";
import { Button } from "@/components/ui/button";
import { compactTaskContext } from "@/runtime/context-compaction-query";

/** Matches the meter's warning band, so the button appears exactly when the bar turns yellow. */
const COMPACT_OFFER_UTILIZATION = 0.7;

const OUTCOME_MESSAGES: Record<string, string> = {
	nothing_to_drop: "Nothing to compact: this conversation is already short enough.",
	no_history: "Nothing to compact yet: this task has no saved conversation.",
	session_busy: "The agent is working. Stop the turn before compacting.",
};

export interface ClineContextCompactButtonProps {
	taskId: string;
	workspaceId: string | null;
	contextTokens: number | null | undefined;
	contextWindowTokens: number | null | undefined;
	contextBudgetTokens?: number | null;
	contextLimitHit?: { limit: number; at: number } | null;
	/** A running turn owns the history, so compaction is offered but disabled. */
	isRunning: boolean;
}

export function ClineContextCompactButton({
	taskId,
	workspaceId,
	contextTokens,
	contextWindowTokens,
	contextBudgetTokens,
	contextLimitHit,
	isRunning,
}: ClineContextCompactButtonProps): React.ReactElement | null {
	const [isCompacting, setIsCompacting] = useState(false);
	const { utilization, isOverCapacity } = resolveContextUtilization({
		contextTokens,
		contextWindowTokens,
		contextBudgetTokens,
		contextLimitHit,
	});
	if (!workspaceId) {
		return null;
	}

	const handleClick = async (): Promise<void> => {
		if (isCompacting) {
			return;
		}
		setIsCompacting(true);
		try {
			const result = await compactTaskContext(workspaceId, taskId);
			if (result.ok) {
				showAppToast({ intent: "success", message: "Compacted the conversation." });
				return;
			}
			const message = OUTCOME_MESSAGES[result.outcome] ?? result.error ?? "Could not compact the conversation.";
			notifyError(message, { key: `compact:${taskId}` });
		} catch (error) {
			notifyError(error instanceof Error ? error.message : String(error), { key: `compact:${taskId}` });
		} finally {
			setIsCompacting(false);
		}
	};

	// Nothing measured yet means nothing to compact on the strength of a number: stay quiet.
	if (!isOverCapacity && utilization < COMPACT_OFFER_UTILIZATION) {
		return null;
	}

	return (
		<Button
			className="ml-1"
			disabled={isRunning || isCompacting}
			icon={<Minimize2 size={14} />}
			onClick={() => {
				void handleClick();
			}}
			size="xs"
			title={
				isRunning
					? "Compact conversation (stop the turn first)"
					: "Compact conversation: drop the older history so the next request fits the context budget"
			}
			variant="ghost"
		>
			{isCompacting ? "Compacting…" : "Compact"}
		</Button>
	);
}
