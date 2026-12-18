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
import type { RuntimeTaskCompactionStats, RuntimeTaskContextCompactResponse } from "@/runtime/types";
import { formatTokenCount } from "@/utils/format-usage";

/** Matches the meter's warning band, so the button appears exactly when the bar turns yellow. */
const COMPACT_OFFER_UTILIZATION = 0.7;

export interface ClineContextCompactButtonProps {
	taskId: string;
	workspaceId: string | null;
	contextTokens: number | null | undefined;
	contextWindowTokens: number | null | undefined;
	contextBudgetTokens?: number | null;
	contextLimitHit?: { limit: number; at: number } | null;
	/** What compaction did last time, so the tooltip can report its own history. */
	lastCompaction?: RuntimeTaskCompactionStats | null;
	/** A running turn owns the history, so compaction is offered but disabled. */
	isRunning: boolean;
}

/**
 * What the click reports when it did not compact.
 *
 * None of these are errors — a no-op with a reason is the honest answer, and a red toast would make
 * the app look broken. Only `failed` (and a thrown request) is an error.
 */
function describeOutcome(
	outcome: RuntimeTaskContextCompactResponse["outcome"],
	numbers: { measured?: number; trigger?: number },
): string | null {
	switch (outcome) {
		case "nothing_reducible": {
			const context =
				typeof numbers.measured === "number" && typeof numbers.trigger === "number"
					? `the prompt measured ${formatTokenCount(numbers.measured)} tokens against a ${formatTokenCount(numbers.trigger)} token trigger, and `
					: "";
			return `Nothing could be reduced: ${context}the rest of the history is already as short as this compaction allows.`;
		}
		case "no_history":
			return "Nothing to compact yet: this task has no saved conversation.";
		case "session_busy":
			return "The agent is working. Stop the turn before compacting.";
		default:
			return null;
	}
}

/** "909.0k → 341.0k measured, 2 so far" — the statistics, only from the provider's own sizes. */
function describeHistory(lastCompaction: RuntimeTaskCompactionStats | null | undefined): string | null {
	if (!lastCompaction) {
		return null;
	}
	const before = lastCompaction.measuredBefore;
	const after = lastCompaction.measuredAfter;
	if (typeof before !== "number") {
		return null;
	}
	const sizes =
		typeof after === "number"
			? `${formatTokenCount(before)} → ${formatTokenCount(after)} measured`
			: `${formatTokenCount(before)} measured, new size pending`;
	const times = lastCompaction.count === 1 ? "once" : `${lastCompaction.count} times`;
	return `Last compaction: ${sizes}, ${times}`;
}

export function ClineContextCompactButton({
	taskId,
	workspaceId,
	contextTokens,
	contextWindowTokens,
	contextBudgetTokens,
	contextLimitHit,
	lastCompaction,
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
			if (result.outcome === "failed") {
				notifyError(result.error ?? "Could not compact the conversation.", { key: `compact:${taskId}` });
				return;
			}
			// A no-op with a reason is not a failure: a red toast would read as a broken app, so
			// these are plainly worded and, where the runtime knows them, quantified.
			const message = describeOutcome(result.outcome, {
				...(result.measuredTokens === undefined ? {} : { measured: result.measuredTokens }),
				...(result.triggerTokens === undefined ? {} : { trigger: result.triggerTokens }),
			});
			if (message) {
				showAppToast({ message });
			}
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

	const history = describeHistory(lastCompaction);
	return (
		<Button
			className="ml-1"
			disabled={isRunning || isCompacting}
			icon={<Minimize2 size={14} />}
			onClick={() => {
				void handleClick();
			}}
			size="xs"
			title={[
				isRunning
					? "Compact conversation (stop the turn first)"
					: "Compact conversation: drop the older history so the next request fits the context budget",
				history,
			]
				.filter(Boolean)
				.join("\n")}
			variant="ghost"
		>
			{isCompacting ? "Compacting…" : "Compact"}
		</Button>
	);
}
