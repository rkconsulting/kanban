// The one box every small readout chip in the app uses.
//
// The composer footer lines its children up on a shared baseline (`items-end`), so two chips next
// to each other must also be the same *height* — the auto-continue badge once stood 28 px tall
// (`h-7`) beside a 22 px cost pill. `PILL_BASE_CLASS` is that single geometry; a tone only changes
// colour, a size only changes the box inside that row, and `overlay` only makes the fill opaque for
// a chip that hovers over content. Call sites that need their own element (a popover trigger button)
// take `pillClassName`.
import type { ReactElement, ReactNode } from "react";

import { cn } from "@/components/ui/cn";

export type PillTone = "neutral" | "warning" | "error";

/**
 * `compact` is the composer footer's readout row: the same `h-6` box the context and tok/s meters
 * occupy, with their 11 px type. A bordered chip beside borderless text has to *share* that height
 * rather than carry its own, or `items-end` leaves its text on a different line (there is no
 * vertical padding to blame: the border is what offsets it).
 */
export type PillSize = "default" | "compact";

/** Geometry shared by the cost readout, the auto-continue badge and anything added later. */
export const PILL_BASE_CLASS = "inline-flex items-center gap-1 whitespace-nowrap rounded-md border";

const PILL_SIZE_CLASS: Record<PillSize, string> = {
	/** ≈22 px tall, 12 px type. */
	default: "px-1.5 py-0.5 text-xs",
	/** `h-6` border-box with no vertical padding, 11 px type — the footer row's control height. */
	compact: "h-6 px-1.5 text-[11px]",
};

const PILL_TONE_CLASS: Record<PillTone, string> = {
	neutral: "border-border text-text-secondary",
	warning: "border-status-orange/30 text-status-orange",
	error: "border-status-red/30 text-status-red",
};

/**
 * The tone tints are translucent, which is right over a flat surface (the composer footer) and wrong
 * over card content: the card's corner group is absolutely positioned, so a 10 % fill lets the text
 * underneath bleed through. A chip that hovers over content therefore fills with the same opaque
 * surface the cost pill uses. Exactly one `bg-*` is emitted either way — `cn` is a plain join, so a
 * second one would be resolved by stylesheet order instead of intent.
 */
const PILL_TONE_TINT_CLASS: Record<PillTone, string> = {
	neutral: "bg-surface-1",
	warning: "bg-status-orange/10",
	error: "bg-status-red/10",
};

const PILL_OVERLAY_BACKGROUND_CLASS = "bg-surface-1";

export interface PillClassNameOptions {
	size?: PillSize;
	/** Opaque fill for a chip that hovers over content (the card's corner group). */
	overlay?: boolean;
	className?: string;
}

export function pillClassName(
	tone: PillTone,
	{ size = "default", overlay = false, className }: PillClassNameOptions = {},
): string {
	const background = overlay ? PILL_OVERLAY_BACKGROUND_CLASS : PILL_TONE_TINT_CLASS[tone];
	return cn(PILL_BASE_CLASS, PILL_SIZE_CLASS[size], background, PILL_TONE_CLASS[tone], className);
}

export interface PillProps {
	tone?: PillTone;
	size?: PillSize;
	/** Opaque fill for a chip that hovers over content (the card's corner group). */
	overlay?: boolean;
	/** Hover text; the chip is too small to explain itself inline. */
	title?: string;
	className?: string;
	children: ReactNode;
}

export function Pill({
	tone = "neutral",
	size = "default",
	overlay = false,
	title,
	className,
	children,
}: PillProps): ReactElement {
	return (
		<span title={title} className={pillClassName(tone, { size, overlay, className })}>
			{children}
		</span>
	);
}
