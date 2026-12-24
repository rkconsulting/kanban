// Renders the chat transcript, virtualized with react-virtuoso in the browser.
// jsdom has no ResizeObserver, so tests and non-measurable environments fall back
// to a plain scroll container that preserves the pinned-to-bottom behaviour.
import { type ReactElement, type ReactNode, useCallback, useLayoutEffect, useRef } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";

import { ClineChatMessageItem } from "@/components/detail-panels/cline-chat-message-item";
import { TranscriptEdgeFades } from "@/components/detail-panels/cline-transcript-edge-fades";
import { ClineTranscriptLoading } from "@/components/detail-panels/cline-transcript-loading";
import { TranscriptScrollButtons } from "@/components/detail-panels/cline-transcript-scroll-buttons";
import { BOTTOM_STICK_THRESHOLD_PX, type BottomStick, useBottomStick } from "@/hooks/use-bottom-stick";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";

interface ClineChatMessageListProps {
	messages: ClineChatMessage[];
	footer?: ReactNode;
	scrollKey?: string;
	/** Render the loading placeholder in place of the transcript (history is being fetched). */
	loading?: boolean;
	/** A fork (or prune) is possible right now — no turn is running. */
	canFork?: boolean;
	canPrune?: boolean;
	onRequestFork?: (message: ClineChatMessage) => void;
	onRequestPrune?: (message: ClineChatMessage) => void;
}

/** The per-row props every branch of the list hands down. */
function toRowProps({
	canFork = false,
	canPrune = false,
	onRequestFork,
	onRequestPrune,
}: Pick<ClineChatMessageListProps, "canFork" | "canPrune" | "onRequestFork" | "onRequestPrune">) {
	return { canFork, canPrune, onRequestFork, onRequestPrune };
}

/*
	Re-pins the transcript whenever its content changes height: new messages, growth of
	the message currently streaming, and footer/action-row changes carried by `scrollKey`.
	A virtualized list measures freshly mounted items a frame later, so the scroll is
	asserted twice - the second pass only runs while the transcript is still pinned.
*/
function useStickToNewestContent(
	messages: ClineChatMessage[],
	scrollKey: string | undefined,
	scrollToBottom: () => void,
): BottomStick {
	const stick = useBottomStick();
	const { isPinned, pin, refreshEdges } = stick;
	const newestRole = messages.at(-1)?.role;

	useLayoutEffect(() => {
		// An emptied transcript (task switch) or a message the user just sent beats a
		// transcript the user had scrolled up in.
		if (messages.length === 0 || newestRole === "user") {
			pin();
		}
		if (!isPinned()) {
			return;
		}
		scrollToBottom();
		// A virtualized list settles and grows its content without emitting a scroll event, so the
		// edge fades are re-measured here rather than waiting for a scroll that never comes.
		refreshEdges();
		const frame = requestAnimationFrame(() => {
			if (isPinned()) {
				scrollToBottom();
				refreshEdges();
			}
		});
		return () => cancelAnimationFrame(frame);
	}, [isPinned, messages, newestRole, pin, refreshEdges, scrollKey, scrollToBottom]);

	return stick;
}

function ScrollableMessageList(props: ClineChatMessageListProps): ReactElement {
	const { messages, footer, scrollKey, loading } = props;
	const containerRef = useRef<HTMLDivElement | null>(null);
	const scrollToBottom = useCallback(() => {
		const container = containerRef.current;
		if (!container) {
			return;
		}
		container.scrollTop = container.scrollHeight;
	}, []);
	const scrollToTop = useCallback(() => {
		const container = containerRef.current;
		if (!container) {
			return;
		}
		container.scrollTop = 0;
	}, []);
	const { scrollerRef, pin, atTop, atBottom, hasMoreAbove, hasMoreBelow } = useStickToNewestContent(
		messages,
		scrollKey,
		scrollToBottom,
	);
	const attachScroller = useCallback(
		(node: HTMLDivElement | null) => {
			containerRef.current = node;
			scrollerRef(node);
		},
		[scrollerRef],
	);
	const handleScrollToBottom = useCallback(() => {
		pin();
		scrollToBottom();
	}, [pin, scrollToBottom]);

	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col">
			{loading ? (
				<ClineTranscriptLoading />
			) : (
				<div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
					<div
						ref={attachScroller}
						className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto px-2 py-3"
					>
						{messages.map((message) => (
							<ClineChatMessageItem key={message.id} message={message} {...toRowProps(props)} />
						))}
					</div>
					<TranscriptEdgeFades showTop={hasMoreAbove} showBottom={hasMoreBelow} />
					<TranscriptScrollButtons
						showTop={!atTop}
						showBottom={!atBottom}
						onScrollToTop={scrollToTop}
						onScrollToBottom={handleScrollToBottom}
					/>
				</div>
			)}
			{footer ? (
				<div className="shrink-0 px-2" data-testid="cline-chat-footer">
					{footer}
				</div>
			) : null}
		</div>
	);
}

function VirtualizedMessageList(props: ClineChatMessageListProps): ReactElement {
	const { messages, footer, scrollKey, loading } = props;
	const virtuosoRef = useRef<VirtuosoHandle | null>(null);
	const scrollToBottom = useCallback(() => {
		// `scrollTo` clamps to the scroller's true end, whereas `scrollToIndex` stops at the
		// end of the last item and would leave the footer below the fold.
		virtuosoRef.current?.scrollTo({ top: Number.MAX_SAFE_INTEGER });
	}, []);
	const scrollToTop = useCallback(() => {
		virtuosoRef.current?.scrollTo({ top: 0 });
	}, []);
	const { scrollerRef, pin, atTop, atBottom, hasMoreAbove, hasMoreBelow } = useStickToNewestContent(
		messages,
		scrollKey,
		scrollToBottom,
	);
	const handleScrollToBottom = useCallback(() => {
		pin();
		scrollToBottom();
	}, [pin, scrollToBottom]);

	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
			{loading ? (
				<ClineTranscriptLoading />
			) : (
				<div className="relative min-h-0 flex-1 overflow-hidden">
					{/*
						The horizontal padding lives on the item wrapper, not on the scroller: Virtuoso
						lays its rows out in an absolutely positioned list that resolves `width: 100%`
						against the scroller's *padding* box, so a `px-*` on the scroller pushed every
						row (and any `w-full` block in it, e.g. the land widget) past the right edge.
						Vertical padding is fine — it only offsets the list's start.
					*/}
					<Virtuoso
						ref={virtuosoRef}
						scrollerRef={scrollerRef}
						style={{ height: "100%" }}
						className="overflow-x-hidden py-3"
						data={messages}
						computeItemKey={(_, message) => message.id}
						alignToBottom
						atBottomThreshold={BOTTOM_STICK_THRESHOLD_PX}
						followOutput="auto"
						itemContent={(_, message) => (
							<div className="px-2 pb-2">
								<ClineChatMessageItem message={message} {...toRowProps(props)} />
							</div>
						)}
					/>
					<TranscriptEdgeFades showTop={hasMoreAbove} showBottom={hasMoreBelow} />
					<TranscriptScrollButtons
						showTop={!atTop}
						showBottom={!atBottom}
						onScrollToTop={scrollToTop}
						onScrollToBottom={handleScrollToBottom}
					/>
				</div>
			)}
			{footer ? (
				<div className="shrink-0 px-2" data-testid="cline-chat-footer">
					{footer}
				</div>
			) : null}
		</div>
	);
}

export function ClineChatMessageList(props: ClineChatMessageListProps): ReactElement {
	const canMeasure = typeof ResizeObserver !== "undefined";
	return canMeasure ? <VirtualizedMessageList {...props} /> : <ScrollableMessageList {...props} />;
}
