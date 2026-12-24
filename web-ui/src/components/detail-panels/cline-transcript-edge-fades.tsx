// Fades the transcript's top and bottom edge while content is hidden past them.
//
// The strips render in the scroller's *wrapper*, never inside the scroller: an absolutely
// positioned child of a scrolling element travels with the content it is meant to fade. They come
// before the jump controls in DOM order, so a control that sits over content keeps its chrome.
//
// A gradient rather than a `mask-image` on the scroller: a mask would also clip the scroller's own
// scrollbar, and react-virtuoso owns that element's inline styles. The colour comes from
// `--transcript-edge-fade`, defaulting to `surface-0`, so a host whose transcript does not sit on
// `surface-0` (the sidebar agent panel is `surface-1`) matches its own background with one class
// instead of a prop threaded through the list.
import type { ReactElement } from "react";

import { cn } from "@/components/ui/cn";

/** Tall enough to read as a fade, short enough not to hide a line of content. */
const FADE_CLASS =
	"pointer-events-none absolute inset-x-0 h-7 from-[var(--transcript-edge-fade,var(--color-surface-0))] to-transparent";

export function TranscriptEdgeFades({ showTop, showBottom }: { showTop: boolean; showBottom: boolean }): ReactElement {
	return (
		<>
			{showTop ? (
				<div
					aria-hidden="true"
					data-testid="transcript-edge-fade-top"
					className={cn(FADE_CLASS, "top-0 bg-linear-to-b")}
				/>
			) : null}
			{showBottom ? (
				<div
					aria-hidden="true"
					data-testid="transcript-edge-fade-bottom"
					className={cn(FADE_CLASS, "bottom-0 bg-linear-to-t")}
				/>
			) : null}
		</>
	);
}
