// Auto-continue readout for the chat composer.
//
// The board card only has room for a one-line pill and deliberately hides quiet stops. The
// composer is where "why was my agent not nudged?" gets a full answer: the recorded decision,
// the agent's own claim, the judge's probability, and whether the nudge was delivered.
import * as RadixPopover from "@radix-ui/react-popover";
import { RotateCcw, ShieldAlert } from "lucide-react";
import type { ReactElement } from "react";

import { cn } from "@/components/ui/cn";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { describeAutoContinueDecision, resolveAutoContinueDisplay } from "@/utils/auto-continue";

export interface AutoContinueDiagnosticsProps {
	summary: RuntimeTaskSessionSummary | null | undefined;
	className?: string;
}

export function AutoContinueDiagnostics({ summary, className }: AutoContinueDiagnosticsProps): ReactElement | null {
	const display = resolveAutoContinueDisplay(summary, { includeQuietStops: true });
	if (!summary || !display) {
		return null;
	}
	const lines = describeAutoContinueDecision(summary).split("\n");
	const Icon = display.tone === "nudged" ? RotateCcw : ShieldAlert;

	return (
		<RadixPopover.Root>
			<RadixPopover.Trigger asChild>
				<button
					type="button"
					aria-label="Auto-continue details"
					data-testid="auto-continue-diagnostics"
					title={display.tooltip}
					className={cn(
						"inline-flex h-7 items-center gap-1 whitespace-nowrap rounded-md border px-1.5 text-xs hover:cursor-pointer",
						display.tone === "nudged"
							? "border-status-orange/30 bg-status-orange/10 text-status-orange"
							: "border-border bg-surface-1 text-text-tertiary hover:bg-surface-3",
						className,
					)}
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
