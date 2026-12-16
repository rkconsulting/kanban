import { describe, expect, it } from "vitest";

import {
	appendPendingUserMessages,
	createOptimisticUserMessage,
	isOptimisticChatMessage,
	matchesPendingUserMessage,
	resolveSettledPendingUserMessages,
	withoutPendingUserMessage,
} from "@/hooks/optimistic-user-messages";
import type { RuntimeTaskChatMessage } from "@/runtime/types";

function createMessage(overrides: Partial<RuntimeTaskChatMessage> = {}): RuntimeTaskChatMessage {
	return {
		id: "runtime-1",
		role: "user",
		content: "Ship it",
		createdAt: 10,
		...overrides,
	};
}

describe("createOptimisticUserMessage", () => {
	it("builds a user bubble the transcript can render immediately", () => {
		const pending = createOptimisticUserMessage({
			taskId: "task-1",
			text: "Ship it",
			images: [{ id: "img-1", data: "abc", mimeType: "image/png" }],
		});

		expect(pending.message.role).toBe("user");
		expect(pending.message.content).toBe("Ship it");
		expect(pending.message.images?.map((image) => image.id)).toEqual(["img-1"]);
		expect(isOptimisticChatMessage(pending.message)).toBe(true);
		expect(pending.content).toBe("Ship it");
		expect(pending.imageIds).toEqual(["img-1"]);
	});

	it("normalises the text the runtime will record for the same turn", () => {
		const pending = createOptimisticUserMessage({ taskId: "task-1", text: "  Ship it\n" });

		expect(pending.content).toBe("Ship it");
		expect(pending.message.images).toBeUndefined();
	});

	it("gives every bubble its own id, even for identical text", () => {
		const first = createOptimisticUserMessage({ taskId: "task-1", text: "Ship it" });
		const second = createOptimisticUserMessage({ taskId: "task-1", text: "Ship it" });

		expect(first.message.id).not.toBe(second.message.id);
	});
});

describe("matchesPendingUserMessage", () => {
	it("recognises the runtime's copy of a text turn", () => {
		const pending = createOptimisticUserMessage({ taskId: "task-1", text: "Ship it" });

		expect(matchesPendingUserMessage(pending, createMessage({ content: " Ship it " }))).toBe(true);
		expect(matchesPendingUserMessage(pending, createMessage({ content: "Ship it now" }))).toBe(false);
	});

	it("never matches an assistant message or another optimistic bubble", () => {
		const pending = createOptimisticUserMessage({ taskId: "task-1", text: "Ship it" });

		expect(matchesPendingUserMessage(pending, createMessage({ role: "assistant" }))).toBe(false);
		expect(matchesPendingUserMessage(pending, pending.message)).toBe(false);
	});

	it("identifies an image-only turn by its attachments", () => {
		const pending = createOptimisticUserMessage({
			taskId: "task-1",
			text: "",
			images: [{ id: "img-1", data: "abc", mimeType: "image/png" }],
		});

		expect(
			matchesPendingUserMessage(
				pending,
				createMessage({ content: "", images: [{ id: "img-1", data: "abc", mimeType: "image/png" }] }),
			),
		).toBe(true);
		expect(matchesPendingUserMessage(pending, createMessage({ content: "" }))).toBe(false);
	});
});

describe("resolveSettledPendingUserMessages", () => {
	it("retires the echoed bubble and keeps the rest", () => {
		const first = createOptimisticUserMessage({ taskId: "task-1", text: "First" });
		const second = createOptimisticUserMessage({ taskId: "task-1", text: "Second" });

		const remaining = resolveSettledPendingUserMessages([first, second], [createMessage({ content: "First" })]);

		expect(remaining.map((pending) => pending.message.id)).toEqual([second.message.id]);
	});

	it("maps two identical sends onto two confirmed messages, oldest first", () => {
		const first = createOptimisticUserMessage({ taskId: "task-1", text: "Again" });
		const second = createOptimisticUserMessage({ taskId: "task-1", text: "Again" });

		const afterFirstEcho = resolveSettledPendingUserMessages(
			[first, second],
			[createMessage({ id: "runtime-1", content: "Again" })],
		);
		expect(afterFirstEcho.map((pending) => pending.message.id)).toEqual([second.message.id]);

		const afterSecondEcho = resolveSettledPendingUserMessages(afterFirstEcho, [
			createMessage({ id: "runtime-2", content: "Again" }),
		]);
		expect(afterSecondEcho).toEqual([]);
	});

	it("returns the same array when nothing settled", () => {
		const pending = createOptimisticUserMessage({ taskId: "task-1", text: "Ship it" });
		const pendingMessages = [pending];

		expect(resolveSettledPendingUserMessages(pendingMessages, [])).toBe(pendingMessages);
		expect(resolveSettledPendingUserMessages(pendingMessages, [createMessage({ content: "Other" })])).toBe(
			pendingMessages,
		);
	});
});

describe("withoutPendingUserMessage", () => {
	it("drops one bubble by id and is a no-op for an unknown id", () => {
		const pending = createOptimisticUserMessage({ taskId: "task-1", text: "Ship it" });
		const pendingMessages = [pending];

		expect(withoutPendingUserMessage(pendingMessages, pending.message.id)).toEqual([]);
		expect(withoutPendingUserMessage(pendingMessages, "missing")).toBe(pendingMessages);
	});
});

describe("appendPendingUserMessages", () => {
	it("appends the unconfirmed bubbles after the confirmed transcript", () => {
		const confirmed = createMessage({ id: "runtime-1", content: "Earlier turn" });
		const pending = createOptimisticUserMessage({ taskId: "task-1", text: "Ship it" });

		expect(appendPendingUserMessages([confirmed], [pending]).map((message) => message.id)).toEqual([
			"runtime-1",
			pending.message.id,
		]);
	});

	it("returns the confirmed list untouched when nothing is pending", () => {
		const confirmed = [createMessage()];

		expect(appendPendingUserMessages(confirmed, [])).toBe(confirmed);
	});
});
