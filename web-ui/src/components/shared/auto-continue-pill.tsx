// Auto-continue readout for a task, rendered identically on the board card (which is also the
// detail sidebar) and in the detail action row.
//
// It shows two different things on purpose: the amber "Kanban nudged this N×" pill, and a muted
// "No nudge" pill for the case that used to be invisible — the agent said work remained and
// Kanban did not nudge it. The hover text carries the recorded reason.
import { RotateCcw, ShieldAlert } from "lucide-react";
import type { ReactElement } from "react";

import { cn } from "@/components/ui/cn";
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
	const Icon = display.tone === "nudged" ? RotateCcw : ShieldAlert;
	return (
		<span
			title={display.tooltip}
			className={cn(
				"inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs",
				display.tone === "nudged"
					? "border-status-orange/30 bg-status-orange/10 text-status-orange"
					: "border-border bg-surface-1 text-text-tertiary",
				className,
			)}
		>
			<Icon size={12} className="shrink-0" />
			<span>{display.label}</span>
		</span>
	);
}
