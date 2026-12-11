// The one box every small readout chip in the app uses.
//
// The composer footer lines its children up on a shared baseline (`items-end`), so two chips next
// to each other must also be the same *height* — the auto-continue badge once stood 28 px tall
// (`h-7`) beside a 22 px cost pill. `PILL_BASE_CLASS` is that single geometry; a tone only changes
// colour. Call sites that need their own element (a popover trigger button) take `pillClassName`.
import type { ReactElement, ReactNode } from "react";

import { cn } from "@/components/ui/cn";

export type PillTone = "neutral" | "warning" | "error";

/** Geometry shared by the cost readout, the auto-continue badge and anything added later. */
export const PILL_BASE_CLASS =
	"inline-flex items-center gap-1 whitespace-nowrap rounded-md border px-1.5 py-0.5 text-xs";

const PILL_TONE_CLASS: Record<PillTone, string> = {
	neutral: "border-border bg-surface-1 text-text-secondary",
	warning: "border-status-orange/30 bg-status-orange/10 text-status-orange",
	error: "border-status-red/30 bg-status-red/10 text-status-red",
};

export function pillClassName(tone: PillTone, className?: string): string {
	return cn(PILL_BASE_CLASS, PILL_TONE_CLASS[tone], className);
}

export interface PillProps {
	tone?: PillTone;
	/** Hover text; the chip is too small to explain itself inline. */
	title?: string;
	className?: string;
	children: ReactNode;
}

export function Pill({ tone = "neutral", title, className, children }: PillProps): ReactElement {
	return (
		<span title={title} className={pillClassName(tone, className)}>
			{children}
		</span>
	);
}
