// Tracks whether a scroll container is stuck to its newest content.
//
// The stick is driven by real scroll events only. Streamed chat content grows the
// container without emitting a scroll event, so growth by itself never unpins the
// transcript. That is the difference to react-virtuoso's own `atBottomStateChange`,
// whose `atBottom` flips to false whenever content grows faster than its follow-up
// scroll ("SIZE_INCREASED"), which latched auto-scroll off for the rest of the turn.
import { useCallback, useEffect, useRef, useState } from "react";

/** Distance from the true bottom that still counts as pinned to it. */
export const BOTTOM_STICK_THRESHOLD_PX = 48;

export interface BottomStick {
	/** Attach to the scroll container; react-virtuoso's `scrollerRef` accepts it too. */
	scrollerRef: (element: HTMLElement | Window | null) => void;
	/** Whether new content should be scrolled into view. */
	isPinned: () => boolean;
	/** Re-pin after a deliberate jump, e.g. when the user sends a message. */
	pin: () => void;
	/** Whether the scroller shows its oldest content; drives the jump-to-top control. */
	atTop: boolean;
	/** Whether the scroller shows its newest content; drives the jump-to-bottom control. */
	atBottom: boolean;
}

function isNearBottom(element: HTMLElement, thresholdPx: number): boolean {
	return element.scrollHeight - element.scrollTop - element.clientHeight <= thresholdPx;
}

function isNearTop(element: HTMLElement, thresholdPx: number): boolean {
	return element.scrollTop <= thresholdPx;
}

export function useBottomStick(thresholdPx: number = BOTTOM_STICK_THRESHOLD_PX): BottomStick {
	const pinnedRef = useRef(true);
	const [scroller, setScroller] = useState<HTMLElement | null>(null);
	// Same listener as the pin, published as state for the jump controls. The equality guard keeps
	// a scroll event that changes no edge from re-rendering the transcript.
	const [edges, setEdges] = useState({ atTop: true, atBottom: true });

	const scrollerRef = useCallback((element: HTMLElement | Window | null) => {
		setScroller(element instanceof HTMLElement ? element : null);
	}, []);

	const isPinned = useCallback(() => pinnedRef.current, []);

	const pin = useCallback(() => {
		pinnedRef.current = true;
	}, []);

	useEffect(() => {
		if (!scroller) {
			return;
		}
		const syncScrollState = () => {
			pinnedRef.current = isNearBottom(scroller, thresholdPx);
			const nextAtTop = isNearTop(scroller, thresholdPx);
			const nextAtBottom = isNearBottom(scroller, thresholdPx);
			setEdges((previous) =>
				previous.atTop === nextAtTop && previous.atBottom === nextAtBottom
					? previous
					: { atTop: nextAtTop, atBottom: nextAtBottom },
			);
		};
		syncScrollState();
		scroller.addEventListener("scroll", syncScrollState, { passive: true });
		return () => scroller.removeEventListener("scroll", syncScrollState);
	}, [scroller, thresholdPx]);

	return { scrollerRef, isPinned, pin, atTop: edges.atTop, atBottom: edges.atBottom };
}
