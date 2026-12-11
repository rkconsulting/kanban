// Auto-continue readout for the chat composer.
//
// Same two states as the card (an actual nudge, or a nudge that failed) and the same box as the cost
// pill beside it — it is a badge, not a panel. What makes it worth a click here is the detail: the
// recorded decision, the agent's own claim, the judge's probability, and whether the nudge landed.
import * as RadixPopover from "@radix-ui/react-popover";
import { RotateCcw, TriangleAlert } from "lucide-react";
import type { ReactElement } from "react";

import { cn } from "@/components/ui/cn";
import { pillClassName } from "@/components/ui/pill";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { describeAutoContinueDecision, resolveAutoContinueDisplay } from "@/utils/auto-continue";

export interface AutoContinueDiagnosticsProps {
	summary: RuntimeTaskSessionSummary | null | undefined;
	className?: string;
}

export function AutoContinueDiagnostics({ summary, className }: AutoContinueDiagnosticsProps): ReactElement | null {
	const display = resolveAutoContinueDisplay(summary);
	if (!summary || !display) {
		return null;
	}
	const lines = describeAutoContinueDecision(summary).split("\n");
	const isNudge = display.tone === "nudged";
	const Icon = isNudge ? RotateCcw : TriangleAlert;

	return (
		<RadixPopover.Root>
			<RadixPopover.Trigger asChild>
				<button
					type="button"
					aria-label="Auto-continue details"
					data-testid="auto-continue-diagnostics"
					title={display.tooltip}
					className={pillClassName(isNudge ? "warning" : "error", cn("hover:cursor-pointer", className))}
				>
					<Icon size={12} className="shrink-0" />
					<span>{display.label}</span>
				</button>
			</RadixPopover.Trigger>
			<RadixPopover.Portal>
				<RadixPopover.Content
					className="z-50 w-[320px] rounded-lg border border-border bg-surface-2 p-3 shadow-xl"
					style={{ animation: "kb-tooltip-show 100ms ease" }}
					sideOffset={5}
					align="end"
				>
					<p className="m-0 text-[13px] font-medium text-text-primary">Auto-continue</p>
					<ul className="mt-2 mb-0 grid list-none gap-1 p-0 text-[12px] text-text-secondary">
						{lines.map((line, index) => (
							<li key={`${index}-${line}`}>{line}</li>
						))}
					</ul>
				</RadixPopover.Content>
			</RadixPopover.Portal>
		</RadixPopover.Root>
	);
}
