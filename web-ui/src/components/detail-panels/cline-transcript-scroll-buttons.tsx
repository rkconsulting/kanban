// Jump-to-top / jump-to-bottom controls for the chat transcript.
//
// They render in the scroller's *wrapper*, never inside the scroller: an absolutely positioned
// child of a scrolling element travels with the content it is meant to jump past. The top control
// reserves the changes-pane toggle's slot at `top-11`, so the two stack instead of colliding.
//
// Labels are native `title`/`aria-label` rather than `ui/tooltip`: these live in virtualized rows
// and in tests that mount the list without a `TooltipProvider`.
import { ArrowDown, ArrowUp } from "lucide-react";
import type { ReactElement } from "react";

import { Button } from "@/components/ui/button";

export function TranscriptScrollButtons({
	showTop,
	showBottom,
	onScrollToTop,
	onScrollToBottom,
}: {
	showTop: boolean;
	showBottom: boolean;
	onScrollToTop: () => void;
	onScrollToBottom: () => void;
}): ReactElement {
	return (
		<>
			{showTop ? (
				<Button
					variant="floating"
					size="sm"
					icon={<ArrowUp size={16} />}
					onClick={onScrollToTop}
					title="Scroll to top"
					aria-label="Scroll to top"
					className="absolute right-2 top-11 z-10"
				/>
			) : null}
			{showBottom ? (
				<Button
					variant="floating"
					size="sm"
					icon={<ArrowDown size={16} />}
					onClick={onScrollToBottom}
					title="Scroll to bottom"
					aria-label="Scroll to bottom"
					className="absolute bottom-2 right-2 z-10"
				/>
			) : null}
		</>
	);
}
