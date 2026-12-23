// Manages the message list and send or cancel lifecycle for one native Cline session.
// It merges loaded history with streamed updates and guards against stale task
// switches so chat surfaces can stay reactive without duplicating logic.
import { isClineClearSlashCommand } from "@runtime-cline-slash-commands";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ClineChatActionResult } from "@/hooks/use-cline-chat-runtime-actions";
import { useOptimisticUserMessages } from "@/hooks/use-optimistic-user-messages";
import { useTranscriptCacheScope } from "@/hooks/use-transcript-cache-scope";
import { mergeTaskChatMessages, upsertTaskChatMessage } from "@/runtime/task-chat-messages";
import type { RuntimeTaskChatMessage, RuntimeTaskImage, RuntimeTaskSessionMode } from "@/runtime/types";
import {
	invalidateCachedTranscript,
	isCachedTranscriptCurrent,
	readCachedTranscript,
} from "@/stores/transcript-cache-store";

export type ClineChatMessage = RuntimeTaskChatMessage;

interface UseClineChatSessionInput {
	taskId: string;
	/** Project the task belongs to; scopes the transcript cache and its invalidation. */
	projectId?: string | null;
	/**
	 * The task summary's `updatedAt`. It is compared with the stamp a cached transcript was written
	 * from, so an entry written before a turn ran is refreshed instead of shown as current.
	 */
	historyUpdatedAt?: number | null;
	onSendMessage?: (
		taskId: string,
		text: string,
		options?: { mode?: RuntimeTaskSessionMode; images?: RuntimeTaskImage[] },
	) => Promise<ClineChatActionResult>;
	onCancelTurn?: (taskId: string) => Promise<{ ok: boolean; message?: string }>;
	onLoadMessages?: (taskId: string) => Promise<ClineChatMessage[] | null>;
	incomingMessages?: ClineChatMessage[] | null;
	incomingMessage?: ClineChatMessage | null;
}

interface UseClineChatSessionResult {
	messages: ClineChatMessage[];
	isSending: boolean;
	/** True while a send is on its way to the runtime (the transcript may already show it). */
	isDispatching: boolean;
	isCanceling: boolean;
	/** True while the persisted history for this task is being loaded. */
	isLoadingHistory: boolean;
	error: string | null;
	sendMessage: (
		text: string,
		options?: { mode?: RuntimeTaskSessionMode; images?: RuntimeTaskImage[] },
	) => Promise<boolean>;
	cancelTurn: () => Promise<boolean>;
	/**
	 * Drop what is shown and re-read the persisted history. Used when the conversation itself was
	 * replaced (a fork, a prong switch, a prune): the tail belongs to a conversation that is gone.
	 */
	reloadChat: () => void;
}

export function useClineChatSession({
	taskId,
	projectId = null,
	historyUpdatedAt = null,
	onSendMessage,
	onCancelTurn,
	onLoadMessages,
	incomingMessages = null,
	incomingMessage = null,
}: UseClineChatSessionInput): UseClineChatSessionResult {
	const [messages, setMessages] = useState<ClineChatMessage[]>([]);
	const [isSending, setIsSending] = useState(false);
	const [isCanceling, setIsCanceling] = useState(false);
	// Start in the loading state when history will be fetched, so the transcript can show its
	// loading placeholder on the very first paint instead of flashing an empty pane.
	const [isLoading, setIsLoading] = useState(() => Boolean(onLoadMessages));
	// Bumped when the runtime discards this task's live chat, so the transcript re-reads the
	// persisted history instead of staying empty (see the cleared-buffer effect below).
	const [reloadToken, setReloadToken] = useState(0);
	const [error, setError] = useState<string | null>(null);
	// The user's own turn is shown the moment it is sent, then retired when the runtime echoes its
	// copy back. A cold thread's start is seconds long; that wait belongs behind a visible message.
	const optimistic = useOptimisticUserMessages({ taskId, messages });

	useEffect(() => {
		setMessages([]);
		optimistic.clear();
		setError(null);
	}, [optimistic.clear, taskId]);

	// Pin this task and keep its cached entry in step with what is shown. Declared before the load, so
	// the pin is in place before anything can evict or write.
	useTranscriptCacheScope({ projectId, taskId, historyUpdatedAt, messages });

	// Read only when a load decides whether a cached transcript is still current: a turn moves the
	// stamp on every streamed delta, and as a dependency it would re-run the load continuously.
	const historyUpdatedAtRef = useRef(historyUpdatedAt);
	historyUpdatedAtRef.current = historyUpdatedAt;

	useEffect(() => {
		if (!onLoadMessages) {
			setMessages([]);
			return;
		}
		setError(null);
		// A cached transcript is the whole point of the cache: it is on screen at once, with no
		// history request and without the loading placeholder a first visit shows.
		const cached = readCachedTranscript(projectId, taskId);
		if (cached) {
			setIsLoading(false);
			setMessages((currentMessages) => mergeTaskChatMessages(cached.messages, currentMessages));
			optimistic.settle(cached.messages);
			if (isCachedTranscriptCurrent(cached, historyUpdatedAtRef.current)) {
				return;
			}
			// The task was reported as having moved on since the entry was written (a turn ran while
			// it was not on screen), so refresh it in the background: what is shown stays put while
			// the newer history lands.
		} else {
			setIsLoading(true);
		}
		let cancelled = false;
		void onLoadMessages(taskId)
			.then((loadedMessages) => {
				if (cancelled) {
					return;
				}
				setMessages((currentMessages) => mergeTaskChatMessages(loadedMessages ?? [], currentMessages));
				// A reload can also be the first sight of a turn this surface sent: retire its
				// optimistic bubble in the same pass that brings the runtime's copy in.
				optimistic.settle(loadedMessages ?? []);
			})
			.catch((loadError) => {
				if (cancelled) {
					return;
				}
				const message = loadError instanceof Error ? loadError.message : String(loadError);
				setError(message);
			})
			.finally(() => {
				if (!cancelled) {
					setIsLoading(false);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [onLoadMessages, optimistic.settle, projectId, reloadToken, taskId]);

	/**
	 * Drop what is shown and re-read the persisted history.
	 *
	 * The empty step is not optional: the load below *merges*, so a plain re-read would union the
	 * replaced conversation's tail back in. This is one function so a runtime-driven clear, a fork
	 * and a prong switch cannot drift apart.
	 */
	const reloadChat = useCallback(() => {
		// The conversation was replaced, so the cached copy is not a shortcut to anything: drop it
		// and let the load re-read history, which is the only source of truth here.
		invalidateCachedTranscript(projectId, taskId);
		setMessages([]);
		// The chat it belonged to is gone; a bubble the runtime never echoed cannot outlive it.
		optimistic.clear();
		setReloadToken((token) => token + 1);
	}, [optimistic.clear, projectId, taskId]);

	useEffect(() => {
		if (incomingMessages === null) {
			return;
		}
		if (incomingMessages.length === 0) {
			// An explicit empty buffer is the runtime discarding this task's live chat: a restore
			// from Done (which rebuilds the transcript from persisted history), `/clear`, or another
			// prong being opened. Dropping what we show is not enough — the history still exists on
			// the runtime, and nothing would load it again, so the transcript stayed blank until its
			// surface remounted. Re-read it.
			reloadChat();
			return;
		}
		setMessages((currentMessages) => mergeTaskChatMessages(currentMessages, incomingMessages));
		optimistic.settle(incomingMessages);
	}, [incomingMessages, optimistic.settle, reloadChat]);

	useEffect(() => {
		if (!incomingMessage) {
			return;
		}
		setMessages((currentMessages) => upsertTaskChatMessage(currentMessages, incomingMessage));
		// The runtime's own copy of a just-sent turn is what retires the optimistic bubble.
		optimistic.settle([incomingMessage]);
	}, [incomingMessage, optimistic.settle]);

	const cancelTurn = useCallback(async (): Promise<boolean> => {
		if (!onCancelTurn || isCanceling) {
			return false;
		}
		setError(null);
		setIsCanceling(true);
		try {
			const result = await onCancelTurn(taskId);
			if (!result.ok) {
				setError(result.message ?? "Could not cancel turn.");
				return false;
			}
			return true;
		} catch (cancelError) {
			const message = cancelError instanceof Error ? cancelError.message : String(cancelError);
			setError(message);
			return false;
		} finally {
			setIsCanceling(false);
		}
	}, [isCanceling, onCancelTurn, taskId]);

	const sendMessage = useCallback(
		async (
			text: string,
			options?: { mode?: RuntimeTaskSessionMode; images?: RuntimeTaskImage[] },
		): Promise<boolean> => {
			const trimmed = text.trim();
			const hasImages = Boolean(options?.images && options.images.length > 0);
			if ((!trimmed && !hasImages) || !onSendMessage) {
				return false;
			}

			setError(null);
			setIsSending(true);
			// Only a turn gets a bubble: `/clear` is a command the runtime answers by discarding the
			// chat, so showing it as a user message would leave text in a transcript that never had it.
			const pendingId = isClineClearSlashCommand(trimmed) ? null : optimistic.begin(trimmed, options?.images);

			try {
				const result = options
					? await onSendMessage(taskId, trimmed, options)
					: await onSendMessage(taskId, trimmed);
				if (!result.ok) {
					const message = result.message ?? "Could not send message.";
					setError(message);
					optimistic.cancel(pendingId);
					return false;
				}
				const sentMessage = result.chatMessage ?? null;
				if (sentMessage) {
					// The same pass that adds the runtime's copy retires the optimistic one, so the
					// message never blinks out between the two ids.
					setMessages((currentMessages) => upsertTaskChatMessage(currentMessages, sentMessage));
					optimistic.settle([sentMessage]);
				} else {
					// No echoed message, so let the history decide whether this turn exists. The merge
					// is a union on purpose: replacing is what once dropped a bubble that a reload
					// predating the turn could not contain.
					const loadedMessages = onLoadMessages ? await onLoadMessages(taskId) : null;
					if (loadedMessages) {
						setMessages((currentMessages) => mergeTaskChatMessages(loadedMessages, currentMessages));
						optimistic.settle(loadedMessages);
						// The history is the source of truth: no copy there means this bubble never
						// became a turn (a command, or a send the runtime refused after the fact).
						optimistic.cancel(pendingId);
					}
				}
				return true;
			} catch (sendError) {
				const message = sendError instanceof Error ? sendError.message : String(sendError);
				setError(message);
				optimistic.cancel(pendingId);
				return false;
			} finally {
				setIsSending(false);
			}
		},
		[onLoadMessages, onSendMessage, optimistic.begin, optimistic.cancel, optimistic.settle, taskId],
	);

	return {
		messages: optimistic.messages,
		isSending: isSending || isLoading,
		isDispatching: isSending,
		isCanceling,
		isLoadingHistory: isLoading,
		error,
		sendMessage,
		cancelTurn,
		reloadChat,
	};
}
