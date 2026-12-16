// Owns the optimistic user bubbles a chat transcript shows before the runtime echoes them back.
// The transcript must react to a send instantly (a cold thread can take seconds to start), while
// the confirmed history stays the runtime's own list — so the two are kept apart and composed.
import { useCallback, useMemo, useState } from "react";

import {
	appendPendingUserMessages,
	createOptimisticUserMessage,
	type PendingUserMessage,
	resolveSettledPendingUserMessages,
	withoutPendingUserMessage,
} from "@/hooks/optimistic-user-messages";
import type { RuntimeTaskChatMessage, RuntimeTaskImage } from "@/runtime/types";

export interface UseOptimisticUserMessagesResult {
	/** Confirmed history followed by the bubbles the runtime has not echoed yet. */
	messages: RuntimeTaskChatMessage[];
	/** Show a user turn now; returns the id to cancel with. */
	begin: (text: string, images?: RuntimeTaskImage[]) => string;
	/** Retire one bubble (a send that reached nothing, or a command that records no turn). */
	cancel: (messageId: string | null) => void;
	/** Retire every bubble the runtime has now echoed back. */
	settle: (confirmedMessages: RuntimeTaskChatMessage[]) => void;
	/** Drop every bubble — the runtime discarded this task's chat, or another task was opened. */
	clear: () => void;
}

export function useOptimisticUserMessages({
	taskId,
	messages,
}: {
	taskId: string;
	/** The confirmed (runtime-owned) transcript. */
	messages: RuntimeTaskChatMessage[];
}): UseOptimisticUserMessagesResult {
	const [pendingMessages, setPendingMessages] = useState<PendingUserMessage[]>([]);
	const visibleMessages = useMemo(
		() => appendPendingUserMessages(messages, pendingMessages),
		[messages, pendingMessages],
	);

	const begin = useCallback(
		(text: string, images?: RuntimeTaskImage[]): string => {
			const pending = createOptimisticUserMessage({ taskId, text, images });
			setPendingMessages((current) => [...current, pending]);
			return pending.message.id;
		},
		[taskId],
	);

	const cancel = useCallback((messageId: string | null) => {
		if (!messageId) {
			return;
		}
		setPendingMessages((current) => withoutPendingUserMessage(current, messageId));
	}, []);

	const settle = useCallback((confirmedMessages: RuntimeTaskChatMessage[]) => {
		setPendingMessages((current) => resolveSettledPendingUserMessages(current, confirmedMessages));
	}, []);

	const clear = useCallback(() => {
		setPendingMessages((current) => (current.length === 0 ? current : []));
	}, []);

	return { messages: visibleMessages, begin, cancel, settle, clear };
}
