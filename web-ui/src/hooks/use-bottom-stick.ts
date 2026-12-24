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

/**
 * Distance from an edge that still counts as *the edge* when deciding whether content is hidden
 * past it. Deliberately much tighter than the stick threshold: "am I following the newest
 * content?" may tolerate 48 px of slop, while the edge fade promises "there is more content if
 * you scroll" and must not vanish while a line is still hidden.
 */
export const EDGE_EPSILON_PX = 2;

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
	/** Whether content is hidden past the top edge; drives the top fade. */
	hasMoreAbove: boolean;
	/** Whether content is hidden past the bottom edge; drives the bottom fade. */
	hasMoreBelow: boolean;
	/**
	 * Re-reads the edge readouts without touching the pin, for content that grew or settled
	 * without emitting a scroll event (a virtualized list, a restored transcript).
	 */
	refreshEdges: () => void;
}

function isNearBottom(element: HTMLElement, thresholdPx: number): boolean {
	return element.scrollHeight - element.scrollTop - element.clientHeight <= thresholdPx;
}

function isNearTop(element: HTMLElement, thresholdPx: number): boolean {
	return element.scrollTop <= thresholdPx;
}

/** The four edge readouts, published together so one scroll event refreshes them all at once. */
interface EdgeReadout {
	atTop: boolean;
	atBottom: boolean;
	hasMoreAbove: boolean;
	hasMoreBelow: boolean;
}

/** A transcript that has not been laid out yet hides nothing past either edge. */
const AT_REST_EDGES: EdgeReadout = { atTop: true, atBottom: true, hasMoreAbove: false, hasMoreBelow: false };

function areSameEdges(previous: EdgeReadout, next: EdgeReadout): boolean {
	return (
		previous.atTop === next.atTop &&
		previous.atBottom === next.atBottom &&
		previous.hasMoreAbove === next.hasMoreAbove &&
		previous.hasMoreBelow === next.hasMoreBelow
	);
}

export function useBottomStick(thresholdPx: number = BOTTOM_STICK_THRESHOLD_PX): BottomStick {
	const pinnedRef = useRef(true);
	const [scroller, setScroller] = useState<HTMLElement | null>(null);
	// Same listener as the pin, published as state for the jump controls and the edge fades. The
	// equality guard keeps a scroll event that changes no readout from re-rendering the transcript.
	const [edges, setEdges] = useState<EdgeReadout>(AT_REST_EDGES);

	const scrollerRef = useCallback((element: HTMLElement | Window | null) => {
		setScroller(element instanceof HTMLElement ? element : null);
	}, []);

	const isPinned = useCallback(() => pinnedRef.current, []);

	const pin = useCallback(() => {
		pinnedRef.current = true;
	}, []);

	// Edges only: the pin belongs to the scroll listener. A content-change refresh runs right after
	// an asynchronous scroll request, so re-deriving the pin here would read the old position and
	// unpin a transcript that is still following.
	const refreshEdges = useCallback(() => {
		if (!scroller) {
			return;
		}
		const next: EdgeReadout = {
			atTop: isNearTop(scroller, thresholdPx),
			atBottom: isNearBottom(scroller, thresholdPx),
			hasMoreAbove: !isNearTop(scroller, EDGE_EPSILON_PX),
			hasMoreBelow: !isNearBottom(scroller, EDGE_EPSILON_PX),
		};
		setEdges((previous) => (areSameEdges(previous, next) ? previous : next));
	}, [scroller, thresholdPx]);

	useEffect(() => {
		if (!scroller) {
			return;
		}
		const handleScroll = () => {
			pinnedRef.current = isNearBottom(scroller, thresholdPx);
			refreshEdges();
		};
		handleScroll();
		scroller.addEventListener("scroll", handleScroll, { passive: true });
		return () => scroller.removeEventListener("scroll", handleScroll);
	}, [refreshEdges, scroller, thresholdPx]);

	return {
		scrollerRef,
		isPinned,
		pin,
		atTop: edges.atTop,
		atBottom: edges.atBottom,
		hasMoreAbove: edges.hasMoreAbove,
		hasMoreBelow: edges.hasMoreBelow,
		refreshEdges,
	};
}
