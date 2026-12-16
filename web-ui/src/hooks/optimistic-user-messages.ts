// Optimistic user bubbles for the chat transcript.
// A cold thread takes seconds to accept a message (worktree ensure + SDK host start), so the
// user's turn is shown the moment they send it and reconciled with the runtime's own copy once
// that arrives. Pure and React-free: the session hook stays about lifecycle, this owns identity.
import type { RuntimeTaskChatMessage, RuntimeTaskImage } from "@/runtime/types";

const OPTIMISTIC_MESSAGE_ID_PREFIX = "optimistic-user:";
let optimisticSequence = 0;

/** A user bubble the runtime has not echoed back yet. */
export interface PendingUserMessage {
	message: RuntimeTaskChatMessage;
	/** Trimmed text — exactly what the runtime records for a user turn. */
	content: string;
	imageIds: string[];
}

export function isOptimisticChatMessage(message: RuntimeTaskChatMessage): boolean {
	return message.id.startsWith(OPTIMISTIC_MESSAGE_ID_PREFIX);
}

export function createOptimisticUserMessage(input: {
	taskId: string;
	text: string;
	images?: RuntimeTaskImage[];
}): PendingUserMessage {
	optimisticSequence += 1;
	const createdAt = Date.now();
	const images = input.images && input.images.length > 0 ? input.images.map((image) => ({ ...image })) : [];
	return {
		message: {
			id: `${OPTIMISTIC_MESSAGE_ID_PREFIX}${input.taskId}:${createdAt}:${optimisticSequence}`,
			role: "user",
			content: input.text,
			createdAt,
			...(images.length > 0 ? { images } : {}),
		},
		content: input.text.trim(),
		imageIds: images.map((image) => image.id),
	};
}

function readImageIds(message: RuntimeTaskChatMessage): string[] {
	return (message.images ?? []).map((image) => image.id);
}

export function matchesPendingUserMessage(
	pendingMessage: PendingUserMessage,
	message: RuntimeTaskChatMessage,
): boolean {
	if (message.role !== "user" || isOptimisticChatMessage(message)) {
		return false;
	}
	if (pendingMessage.content.length > 0) {
		return message.content.trim() === pendingMessage.content;
	}
	// An image-only turn carries no text to recognise it by, so its attachments are the identity.
	const imageIds = readImageIds(message);
	return (
		imageIds.length === pendingMessage.imageIds.length &&
		imageIds.every((imageId, index) => imageId === pendingMessage.imageIds[index])
	);
}

/**
 * Retires the pending bubbles the runtime has now echoed back, oldest send first, so two identical
 * turns map onto two confirmed messages instead of collapsing into one.
 */
export function resolveSettledPendingUserMessages(
	pendingMessages: PendingUserMessage[],
	confirmedMessages: RuntimeTaskChatMessage[],
): PendingUserMessage[] {
	if (pendingMessages.length === 0 || confirmedMessages.length === 0) {
		return pendingMessages;
	}
	let remaining = pendingMessages;
	for (const message of confirmedMessages) {
		const index = remaining.findIndex((pending) => matchesPendingUserMessage(pending, message));
		if (index < 0) {
			continue;
		}
		if (remaining === pendingMessages) {
			remaining = pendingMessages.slice();
		}
		remaining.splice(index, 1);
	}
	return remaining;
}

export function withoutPendingUserMessage(
	pendingMessages: PendingUserMessage[],
	messageId: string,
): PendingUserMessage[] {
	const remaining = pendingMessages.filter((pending) => pending.message.id !== messageId);
	return remaining.length === pendingMessages.length ? pendingMessages : remaining;
}

/** Confirmed history first, then the bubbles the runtime has not echoed yet (newest last). */
export function appendPendingUserMessages(
	messages: RuntimeTaskChatMessage[],
	pendingMessages: PendingUserMessage[],
): RuntimeTaskChatMessage[] {
	if (pendingMessages.length === 0) {
		return messages;
	}
	return [...messages, ...pendingMessages.map((pending) => pending.message)];
}
