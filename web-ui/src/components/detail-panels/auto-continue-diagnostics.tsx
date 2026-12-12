// Auto-continue readout for the chat composer.
//
// Same states as the card and the same box as the cost pill beside it — it is a badge, not a panel.
// What makes it worth a click here is the detail: the recorded decision, the agent's own claim, the
// judge's probability, whether the nudge landed — and the one control this feature needs, "don't
// nudge this task again", so a task that should run undisturbed can be switched off in a click.
import * as RadixPopover from "@radix-ui/react-popover";
import type { ReactElement } from "react";

import { TONE_PRESENTATION } from "@/components/shared/auto-continue-pill";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { pillClassName } from "@/components/ui/pill";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { describeAutoContinueDecision, resolveAutoContinueDisplay } from "@/utils/auto-continue";

export interface AutoContinueDiagnosticsProps {
	summary: RuntimeTaskSessionSummary | null | undefined;
	className?: string;
	/** Turns nudges off (or back on) for this task. Omit where there is no runtime to call. */
	onSetNudgeDisabled?: (disabled: boolean) => void;
	isSavingNudgeToggle?: boolean;
	nudgeToggleError?: string | null;
}

export function AutoContinueDiagnostics({
	summary,
	className,
	onSetNudgeDisabled,
	isSavingNudgeToggle = false,
	nudgeToggleError = null,
}: AutoContinueDiagnosticsProps): ReactElement | null {
	const display = resolveAutoContinueDisplay(summary);
	if (!summary || !display) {
		return null;
	}
	const lines = describeAutoContinueDecision(summary).split("\n");
	const { pillTone, Icon } = TONE_PRESENTATION[display.tone];
	const isNudgingOff = summary.autoContinueDisabled === true;

	return (
		<RadixPopover.Root>
			<RadixPopover.Trigger asChild>
				<button
					type="button"
					aria-label="Auto-continue details"
					data-testid="auto-continue-diagnostics"
					title={display.tooltip}
					className={pillClassName(pillTone, { className: cn("hover:cursor-pointer", className) })}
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
					{onSetNudgeDisabled ? (
						<div className="mt-3 border-t border-border pt-2.5">
							<Button
								variant="default"
								size="xs"
								fill
								disabled={isSavingNudgeToggle}
								onClick={() => onSetNudgeDisabled(!isNudgingOff)}
							>
								{isNudgingOff ? "Allow nudges again" : "Don't nudge this task"}
							</Button>
							<p className="mt-1.5 mb-0 text-[11px] text-text-tertiary">
								{isNudgingOff
									? "Kanban will leave this task alone until you turn it back on."
									: "Stops Kanban from nudging this task; other tasks keep their own setting."}
							</p>
							{nudgeToggleError ? (
								<p className="mt-1.5 mb-0 text-[11px] text-status-red">{nudgeToggleError}</p>
							) : null}
						</div>
					) : null}
				</RadixPopover.Content>
			</RadixPopover.Portal>
		</RadixPopover.Root>
	);
}
