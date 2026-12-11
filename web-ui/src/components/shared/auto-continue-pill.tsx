// Auto-continue readout for a task, rendered identically on the board card (which is also the
// detail sidebar) and beside the chat composer's send button.
//
// It speaks only when Kanban acted or failed to act: an amber "Kanban nudged this N×" pill, or a red
// "Nudge failed" pill when the loop meant to nudge and could not. A clean stop renders nothing. The
// hover text carries the recorded reason, the judge score and the delivery outcome.
import { RotateCcw, TriangleAlert } from "lucide-react";
import type { ReactElement } from "react";

import { Pill } from "@/components/ui/pill";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { resolveAutoContinueDisplay } from "@/utils/auto-continue";

export interface AutoContinuePillProps {
	summary: RuntimeTaskSessionSummary | null | undefined;
	className?: string;
}

export function AutoContinuePill({ summary, className }: AutoContinuePillProps): ReactElement | null {
	const display = resolveAutoContinueDisplay(summary);
	if (!display) {
		return null;
	}
	const isNudge = display.tone === "nudged";
	const Icon = isNudge ? RotateCcw : TriangleAlert;
	return (
		<Pill tone={isNudge ? "warning" : "error"} title={display.tooltip} className={className}>
			<Icon size={12} className="shrink-0" />
			<span>{display.label}</span>
		</Pill>
	);
}
