// The task's total spend, rendered identically on the board card, in the detail sidebar (same
// component) and in the chat composer's footer readout row.
//
// A card is one task is one session, so all three read the same summary through
// `utils/task-cost.ts` and show the same carried + session + auto-continue total. Deriving the
// figure here instead of per surface is what stops the composer and the card from disagreeing.
import type { ReactElement } from "react";

import { CostPill } from "@/components/shared/cost-pill";
import { cn } from "@/components/ui/cn";
import type { PillSize } from "@/components/ui/pill";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { resolveTaskCostDisplay } from "@/utils/task-cost";

export interface TaskCostPillProps {
	summary: RuntimeTaskSessionSummary | null | undefined;
	/** `compact` for the chat composer's footer row, which shares the meters' `h-6` line. */
	size?: PillSize;
	className?: string;
}

export function TaskCostPill({ summary, size, className }: TaskCostPillProps): ReactElement | null {
	const display = resolveTaskCostDisplay(summary);
	if (!display) {
		return null;
	}
	return <CostPill label={display.label} title={display.tooltip} size={size} className={cn("shrink-0", className)} />;
}
