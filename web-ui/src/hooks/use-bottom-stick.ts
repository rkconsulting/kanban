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
}

function isNearBottom(element: HTMLElement, thresholdPx: number): boolean {
	return element.scrollHeight - element.scrollTop - element.clientHeight <= thresholdPx;
}

export function useBottomStick(thresholdPx: number = BOTTOM_STICK_THRESHOLD_PX): BottomStick {
	const pinnedRef = useRef(true);
	const [scroller, setScroller] = useState<HTMLElement | null>(null);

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
		const syncPinnedState = () => {
			pinnedRef.current = isNearBottom(scroller, thresholdPx);
		};
		syncPinnedState();
		scroller.addEventListener("scroll", syncPinnedState, { passive: true });
		return () => scroller.removeEventListener("scroll", syncPinnedState);
	}, [scroller, thresholdPx]);

	return { scrollerRef, isPinned, pin };
}
