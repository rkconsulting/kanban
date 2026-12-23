// Which branch of the conversation is on screen, and the way to the others.
//
// The number is a *position*, not the prong's id: a prune removes branches, and a position always
// reads "2 of 3" caught up with what is actually there. The prong's own number and where it forked
// live in the tooltip, which is the only place that needs them.
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactElement } from "react";

import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";

export interface ClineChatProngSwitcherProps {
	/** 1-based position among the surviving prongs. */
	position: number;
	total: number;
	/** Tooltip text for the chip (the prong's own description). */
	label: string | null;
	/** A turn is running, so no branch may be opened. */
	disabled: boolean;
	onPrevious: () => void;
	onNext: () => void;
}

export function ClineChatProngSwitcher({
	position,
	total,
	label,
	disabled,
	onPrevious,
	onNext,
}: ClineChatProngSwitcherProps): ReactElement | null {
	if (total < 2) {
		// A conversation with one branch has nothing to switch between; chrome for its own sake.
		return null;
	}
	return (
		<div className="flex shrink-0 items-center gap-1 px-2 pt-2" data-testid="cline-prong-switcher">
			<Button
				variant="ghost"
				size="xs"
				icon={<ChevronLeft size={14} />}
				disabled={disabled || position <= 1}
				onClick={onPrevious}
				aria-label="Previous branch"
				title="Previous branch"
			/>
			<Pill size="compact" title={label ?? undefined}>
				{position} / {total}
			</Pill>
			<Button
				variant="ghost"
				size="xs"
				icon={<ChevronRight size={14} />}
				disabled={disabled || position >= total}
				onClick={onNext}
				aria-label="Next branch"
				title="Next branch"
			/>
			{disabled ? <span className="ml-1 text-[11px] text-text-tertiary">Pause the agent to switch</span> : null}
		</div>
	);
}
