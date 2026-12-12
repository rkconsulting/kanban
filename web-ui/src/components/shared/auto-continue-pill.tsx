// Auto-continue readout for a task. On the board card (which is also the detail sidebar) it is the
// short form in the corner group beside the `✓✓` git mark and the cost pill; the chat composer shows
// the full wording in its diagnostics trigger.
//
// It speaks only when there is something to say: an amber "Kanban nudged this N×" chip, a red
// "Nudge failed" chip when the loop meant to nudge and could not, or a muted "Nudges off" chip while
// the user's own per-task switch is on. A clean stop renders nothing. The hover text carries the
// recorded reason, the judge score and the delivery outcome.
import { BellOff, RotateCcw, TriangleAlert } from "lucide-react";
import type { ReactElement } from "react";

import { Pill } from "@/components/ui/pill";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { type AutoContinueDisplay, resolveAutoContinueDisplay } from "@/utils/auto-continue";

/**
 * One table decides how each state looks, so the card and the composer can never drift apart.
 * `disabled` is neutral on purpose: it is the user's own setting, not an alarm.
 */
export const TONE_PRESENTATION: Record<
	AutoContinueDisplay["tone"],
	{ pillTone: "warning" | "error" | "neutral"; Icon: typeof RotateCcw }
> = {
	nudged: { pillTone: "warning", Icon: RotateCcw },
	error: { pillTone: "error", Icon: TriangleAlert },
	disabled: { pillTone: "neutral", Icon: BellOff },
};

export interface AutoContinuePillProps {
	summary: RuntimeTaskSessionSummary | null | undefined;
	/**
	 * `short` drops the "Auto-continue" prefix (`×N` instead). The card's corner group shares its
	 * width with the `✓✓` git mark and the cost pill; the composer shows the full wording.
	 */
	variant?: "full" | "short";
	/** Opaque fill, for the card corner where the chip hovers over card content. */
	overlay?: boolean;
	className?: string;
}

export function AutoContinuePill({
	summary,
	variant = "full",
	overlay = false,
	className,
}: AutoContinuePillProps): ReactElement | null {
	const display = resolveAutoContinueDisplay(summary);
	if (!display) {
		return null;
	}
	const { pillTone, Icon } = TONE_PRESENTATION[display.tone];
	return (
		<Pill tone={pillTone} overlay={overlay} title={display.tooltip} className={className}>
			<Icon size={12} className="shrink-0" />
			<span>{variant === "short" ? display.shortLabel : display.label}</span>
		</Pill>
	);
}
