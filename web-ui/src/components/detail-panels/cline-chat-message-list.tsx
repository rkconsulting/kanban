// Renders the chat transcript, virtualized with react-virtuoso in the browser.
// jsdom has no ResizeObserver, so tests and non-measurable environments fall back
// to a plain scroll container that preserves the pinned-to-bottom behaviour.
import { type ReactElement, type ReactNode, useCallback, useLayoutEffect, useRef } from "react";
import { Virtuoso, type VirtuosoHandle } from "react-virtuoso";

import { ClineChatMessageItem } from "@/components/detail-panels/cline-chat-message-item";
import { ClineTranscriptLoading } from "@/components/detail-panels/cline-transcript-loading";
import { BOTTOM_STICK_THRESHOLD_PX, useBottomStick } from "@/hooks/use-bottom-stick";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";

interface ClineChatMessageListProps {
	messages: ClineChatMessage[];
	footer?: ReactNode;
	scrollKey?: string;
	/** Render the loading placeholder in place of the transcript (history is being fetched). */
	loading?: boolean;
}

type ScrollerRef = (element: HTMLElement | Window | null) => void;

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
): ScrollerRef {
	const { isPinned, pin, scrollerRef } = useBottomStick();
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
		const frame = requestAnimationFrame(() => {
			if (isPinned()) {
				scrollToBottom();
			}
		});
		return () => cancelAnimationFrame(frame);
	}, [isPinned, messages, newestRole, pin, scrollKey, scrollToBottom]);

	return scrollerRef;
}

function ScrollableMessageList({ messages, footer, scrollKey, loading }: ClineChatMessageListProps): ReactElement {
	const containerRef = useRef<HTMLDivElement | null>(null);
	const scrollToBottom = useCallback(() => {
		const container = containerRef.current;
		if (!container) {
			return;
		}
		container.scrollTop = container.scrollHeight;
	}, []);
	const scrollerRef = useStickToNewestContent(messages, scrollKey, scrollToBottom);
	const attachScroller = useCallback(
		(node: HTMLDivElement | null) => {
			containerRef.current = node;
			scrollerRef(node);
		},
		[scrollerRef],
	);

	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col">
			{loading ? (
				<ClineTranscriptLoading />
			) : (
				<div
					ref={attachScroller}
					className="flex min-h-0 min-w-0 flex-1 flex-col gap-2 overflow-x-hidden overflow-y-auto px-2 py-3"
				>
					{messages.map((message) => (
						<ClineChatMessageItem key={message.id} message={message} />
					))}
				</div>
			)}
			<div className="shrink-0 px-2 pb-3">{footer}</div>
		</div>
	);
}

function VirtualizedMessageList({ messages, footer, scrollKey, loading }: ClineChatMessageListProps): ReactElement {
	const virtuosoRef = useRef<VirtuosoHandle | null>(null);
	const scrollToBottom = useCallback(() => {
		// `scrollTo` clamps to the scroller's true end, whereas `scrollToIndex` stops at the
		// end of the last item and would leave the footer below the fold.
		virtuosoRef.current?.scrollTo({ top: Number.MAX_SAFE_INTEGER });
	}, []);
	const scrollerRef = useStickToNewestContent(messages, scrollKey, scrollToBottom);

	return (
		<div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
			{loading ? (
				<ClineTranscriptLoading />
			) : (
				<div className="min-h-0 flex-1 overflow-hidden">
					<Virtuoso
						ref={virtuosoRef}
						scrollerRef={scrollerRef}
						style={{ height: "100%" }}
						className="overflow-x-hidden px-2 py-3"
						data={messages}
						computeItemKey={(_, message) => message.id}
						alignToBottom
						atBottomThreshold={BOTTOM_STICK_THRESHOLD_PX}
						followOutput="auto"
						itemContent={(_, message) => (
							<div className="pb-2">
								<ClineChatMessageItem message={message} />
							</div>
						)}
					/>
				</div>
			)}
			<div className="shrink-0 px-2 pb-3">{footer}</div>
		</div>
	);
}

export function ClineChatMessageList(props: ClineChatMessageListProps): ReactElement {
	const canMeasure = typeof ResizeObserver !== "undefined";
	return canMeasure ? <VirtualizedMessageList {...props} /> : <ScrollableMessageList {...props} />;
}
