// The task's total spend, rendered identically on the board card, in the detail sidebar (same
// component) and beside the chat composer's send button.
//
// A card is one task is one session, so all three read the same summary through
// `utils/task-cost.ts` and show the same carried + session + auto-continue total. Deriving the
// figure here instead of per surface is what stops the composer and the card from disagreeing.
import type { ReactElement } from "react";

import { CostPill } from "@/components/shared/cost-pill";
import { cn } from "@/components/ui/cn";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { resolveTaskCostDisplay } from "@/utils/task-cost";

export interface TaskCostPillProps {
	summary: RuntimeTaskSessionSummary | null | undefined;
	className?: string;
}

export function TaskCostPill({ summary, className }: TaskCostPillProps): ReactElement | null {
	const display = resolveTaskCostDisplay(summary);
	if (!display) {
		return null;
	}
	return <CostPill label={display.label} title={display.tooltip} className={cn("shrink-0", className)} />;
}
