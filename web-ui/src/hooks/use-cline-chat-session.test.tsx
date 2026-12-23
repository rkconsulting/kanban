import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ClineChatMessage, useClineChatSession } from "@/hooks/use-cline-chat-session";
import type { RuntimeTaskImage, RuntimeTaskSessionMode } from "@/runtime/types";

interface HookSnapshot {
	messageIds: string[];
	lastMessageContent: string | null;
	lastMessageHookEvent: string | null;
	error: string | null;
	isSending: boolean;
	isDispatching: boolean;
	isLoadingHistory: boolean;
	sendMessage: (
		text: string,
		options?: { mode?: RuntimeTaskSessionMode; images?: RuntimeTaskImage[] },
	) => Promise<boolean>;
	/** Drop what is shown and re-read the persisted history (a prong switch, a prune). */
	reloadChat: () => void;
}

function createDeferred<T>() {
	let resolve: (value: T) => void = () => {};
	let reject: (error: unknown) => void = () => {};
	const promise = new Promise<T>((nextResolve, nextReject) => {
		resolve = nextResolve;
		reject = nextReject;
	});
	return {
		promise,
		resolve,
		reject,
	};
}

function HookHarness({
	taskId,
	projectId,
	historyUpdatedAt,
	onSendMessage,
	onLoadMessages,
	incomingMessages,
	incomingMessage,
	onSnapshot,
}: {
	taskId: string;
	projectId?: string | null;
	historyUpdatedAt?: number | null;
	onSendMessage?: (
		taskId: string,
		text: string,
		options?: { mode?: RuntimeTaskSessionMode; images?: RuntimeTaskImage[] },
	) => Promise<{ ok: boolean; message?: string; chatMessage?: ClineChatMessage | null }>;
	onLoadMessages?: (taskId: string) => Promise<ClineChatMessage[] | null>;
	incomingMessages?: ClineChatMessage[] | null;
	incomingMessage?: ClineChatMessage | null;
	onSnapshot: (snapshot: HookSnapshot) => void;
}): null {
	const state = useClineChatSession({
		taskId,
		projectId,
		historyUpdatedAt,
		onSendMessage,
		onLoadMessages,
		incomingMessages,
		incomingMessage,
	});

	useEffect(() => {
		const lastMessage = state.messages.at(-1);
		onSnapshot({
			messageIds: state.messages.map((message) => message.id),
			lastMessageContent: lastMessage?.content ?? null,
			lastMessageHookEvent: lastMessage?.meta?.hookEventName ?? null,
			error: state.error,
			isSending: state.isSending,
			isDispatching: state.isDispatching,
			isLoadingHistory: state.isLoadingHistory,
			sendMessage: state.sendMessage,
			reloadChat: state.reloadChat,
		});
	}, [
		onSnapshot,
		state.error,
		state.isDispatching,
		state.isLoadingHistory,
		state.isSending,
		state.messages,
		state.sendMessage,
		state.reloadChat,
	]);

	return null;
}

describe("useClineChatSession", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	it("appends incoming stream messages and updates existing messages by id", async () => {
		const initialMessage: ClineChatMessage = {
			id: "initial",
			role: "assistant",
			content: "Initial response",
			createdAt: 1,
		};
		const streamedMessage: ClineChatMessage = {
			id: "streamed",
			role: "assistant",
			content: "Stream update",
			createdAt: 2,
		};
		const onLoadMessages = vi.fn(async () => [initialMessage]);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["initial"]);

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					incomingMessage={streamedMessage}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["initial", "streamed"]);
		expect(snapshots.at(-1)?.lastMessageContent).toBe("Stream update");

		const streamedMessageUpdate: ClineChatMessage = {
			...streamedMessage,
			content: "Stream update (continued)",
		};

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					incomingMessage={streamedMessageUpdate}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["initial", "streamed"]);
		expect(snapshots.at(-1)?.lastMessageContent).toBe("Stream update (continued)");
	});

	it("updates existing message when only meta changes", async () => {
		const toolStart: ClineChatMessage = {
			id: "tool-1",
			role: "tool",
			content: "Tool: Read",
			createdAt: 2,
			meta: {
				hookEventName: "tool_call_start",
				toolName: "Read",
				toolCallId: "call-1",
				streamType: "tool",
			},
		};
		const onLoadMessages = vi.fn(async () => [toolStart]);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.lastMessageHookEvent).toBe("tool_call_start");

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					incomingMessage={{
						...toolStart,
						meta: {
							...toolStart.meta,
							hookEventName: "tool_call_end",
						},
					}}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["tool-1"]);
		expect(snapshots.at(-1)?.lastMessageHookEvent).toBe("tool_call_end");
	});

	it("appends the returned chat message after send without reloading history", async () => {
		const onLoadMessages = vi.fn(async () => []);
		const onSendMessage = vi.fn(async () => ({
			ok: true,
			chatMessage: {
				id: "sent-1",
				role: "user" as const,
				content: "Hello",
				createdAt: 3,
			},
		}));
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onSendMessage={onSendMessage}
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			await snapshots.at(-1)?.sendMessage("Hello", { mode: "plan" });
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["sent-1"]);
		expect(snapshots.at(-1)?.lastMessageContent).toBe("Hello");
		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Hello", { mode: "plan" });
		expect(onLoadMessages).toHaveBeenCalledTimes(1);
	});

	it("forwards attached images through the send callback", async () => {
		const onLoadMessages = vi.fn(async () => []);
		const onSendMessage = vi.fn(async () => ({ ok: true }));
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onSendMessage={onSendMessage}
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			await snapshots.at(-1)?.sendMessage("Hello", {
				images: [
					{
						id: "img-1",
						data: "abc123",
						mimeType: "image/png",
					},
				],
			});
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Hello", {
			images: [
				{
					id: "img-1",
					data: "abc123",
					mimeType: "image/png",
				},
			],
		});
	});

	it("allows image-only messages through the send callback", async () => {
		const onLoadMessages = vi.fn(async () => []);
		const onSendMessage = vi.fn(async () => ({ ok: true }));
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onSendMessage={onSendMessage}
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			await snapshots.at(-1)?.sendMessage("   ", {
				images: [
					{
						id: "img-1",
						data: "abc123",
						mimeType: "image/png",
					},
				],
			});
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "", {
			images: [
				{
					id: "img-1",
					data: "abc123",
					mimeType: "image/png",
				},
			],
		});
	});

	it("merges late-loaded history with streamed messages that arrived first", async () => {
		const deferredLoad = createDeferred<ClineChatMessage[] | null>();
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={() => deferredLoad.promise}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={() => deferredLoad.promise}
					incomingMessage={{
						id: "streamed-1",
						role: "assistant",
						content: "Streaming first",
						createdAt: 2,
					}}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["streamed-1"]);

		await act(async () => {
			deferredLoad.resolve([
				{
					id: "loaded-1",
					role: "assistant",
					content: "Loaded history",
					createdAt: 1,
				},
			]);
			await deferredLoad.promise;
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["loaded-1", "streamed-1"]);
		expect(snapshots.at(-1)?.lastMessageContent).toBe("Streaming first");
	});

	it("clears stale messages when switching to another task", async () => {
		const onLoadMessages = vi.fn(async (taskId: string) => {
			if (taskId === "task-1") {
				return [
					{
						id: "task-1-message",
						role: "assistant" as const,
						content: "Task one",
						createdAt: 1,
					},
				];
			}
			return [
				{
					id: "task-2-message",
					role: "assistant" as const,
					content: "Task two",
					createdAt: 2,
				},
			];
		});
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["task-1-message"]);

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-2"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["task-2-message"]);
		expect(snapshots.at(-1)?.lastMessageContent).toBe("Task two");
	});

	it("re-reads the persisted history when the runtime clears the live chat buffer", async () => {
		const loadedMessages: ClineChatMessage[] = [
			{
				id: "loaded-1",
				role: "user",
				content: "Hello",
				createdAt: 1,
			},
			{
				id: "loaded-2",
				role: "assistant",
				content: "Hi there",
				createdAt: 2,
			},
		];
		const onLoadMessages = vi.fn(async () => loadedMessages);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					incomingMessages={null}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["loaded-1", "loaded-2"]);

		// A restore from Done (or `/clear`) makes the runtime discard this task's live chat, which
		// the store reports as an explicit empty buffer. Dropping what we show is only half the job:
		// the persisted transcript still exists on the runtime, so it has to be re-read — otherwise
		// the transcript stayed blank until its surface remounted.
		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					incomingMessages={[]}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(onLoadMessages).toHaveBeenCalledTimes(2);
		expect(snapshots.at(-1)?.messageIds).toEqual(["loaded-1", "loaded-2"]);
	});

	it("replaces the transcript on an explicit reload, never unions the old tail back in", async () => {
		const fullConversation: ClineChatMessage[] = [
			{ id: "turn-1", role: "user", content: "First", createdAt: 1 },
			{ id: "reply-1", role: "assistant", content: "Working", createdAt: 2 },
			{ id: "turn-2", role: "user", content: "Second", createdAt: 3 },
			{ id: "reply-2", role: "assistant", content: "Kept going", createdAt: 4 },
		];
		// A prong switch (or a prune) leaves the runtime holding a *shorter* conversation.
		const forkedConversation: ClineChatMessage[] = [
			{ id: "turn-1", role: "user", content: "First", createdAt: 1 },
			{ id: "reply-1", role: "assistant", content: "Working", createdAt: 2 },
		];
		const onLoadMessages = vi
			.fn<() => Promise<ClineChatMessage[] | null>>()
			.mockResolvedValueOnce(fullConversation)
			.mockResolvedValue(forkedConversation);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});
		expect(snapshots.at(-1)?.messageIds).toEqual(["turn-1", "reply-1", "turn-2", "reply-2"]);

		await act(async () => {
			snapshots.at(-1)?.reloadChat();
			await Promise.resolve();
			await Promise.resolve();
		});

		// The load merges, so the tail could only be gone because the reload emptied first.
		expect(snapshots.at(-1)?.messageIds).toEqual(["turn-1", "reply-1"]);
	});

	it("stays empty when the cleared chat has no persisted history", async () => {
		let persistedHistory: ClineChatMessage[] = [
			{
				id: "loaded-1",
				role: "user",
				content: "Hello",
				createdAt: 1,
			},
		];
		const onLoadMessages = vi.fn(async () => persistedHistory);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					incomingMessages={null}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["loaded-1"]);

		// `/clear` empties the conversation as well as the live buffer, so the re-read finds nothing.
		persistedHistory = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					incomingMessages={[]}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual([]);
	});

	it("preserves loaded history across rerenders when incomingMessages stays null", async () => {
		const loadedMessages: ClineChatMessage[] = [
			{
				id: "loaded-1",
				role: "user",
				content: "Hello",
				createdAt: 1,
			},
			{
				id: "loaded-2",
				role: "assistant",
				content: "Hi there",
				createdAt: 2,
			},
		];
		const onLoadMessages = vi.fn(async () => loadedMessages);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					incomingMessages={null}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["loaded-1", "loaded-2"]);

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={onLoadMessages}
					incomingMessages={null}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["loaded-1", "loaded-2"]);
	});

	it("reports isLoadingHistory while the persisted history loads", async () => {
		const deferredLoad = createDeferred<ClineChatMessage[] | null>();
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onLoadMessages={() => deferredLoad.promise}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.isLoadingHistory).toBe(true);

		await act(async () => {
			deferredLoad.resolve([{ id: "loaded-1", role: "assistant", content: "Hi", createdAt: 1 }]);
			await deferredLoad.promise;
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.isLoadingHistory).toBe(false);
	});

	it("keeps a locally-known message when a send returns no chat message and reloads history", async () => {
		const onLoadMessages = vi.fn(async () => [
			{ id: "loaded-1", role: "assistant" as const, content: "Earlier turn", createdAt: 1 },
		]);
		// A send that races an abort can come back ok with no echoed message; the hook then reloads
		// history. That reload must be a union so the optimistic bubble is not wiped.
		const onSendMessage = vi.fn(async () => ({ ok: true }));
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onSendMessage={onSendMessage}
					onLoadMessages={onLoadMessages}
					incomingMessage={{ id: "local-1", role: "user", content: "My message", createdAt: 2 }}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["loaded-1", "local-1"]);

		await act(async () => {
			await snapshots.at(-1)?.sendMessage("My message");
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["loaded-1", "local-1"]);
	});

	it("shows the user's turn before the send resolves and swaps in the runtime copy", async () => {
		const deferredSend = createDeferred<{ ok: boolean; chatMessage: ClineChatMessage }>();
		const onLoadMessages = vi.fn(async () => []);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onSendMessage={() => deferredSend.promise}
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		let sendPromise: Promise<boolean> | undefined;
		await act(async () => {
			sendPromise = snapshots.at(-1)?.sendMessage("Hello");
			await Promise.resolve();
		});

		// A cold thread takes seconds to accept the message; the transcript must already show it.
		expect(snapshots.at(-1)?.messageIds).toHaveLength(1);
		expect(snapshots.at(-1)?.lastMessageContent).toBe("Hello");
		expect(snapshots.at(-1)?.isDispatching).toBe(true);

		await act(async () => {
			deferredSend.resolve({
				ok: true,
				chatMessage: { id: "sent-1", role: "user", content: "Hello", createdAt: 3 },
			});
			await sendPromise;
			await Promise.resolve();
		});

		// The runtime's own copy replaces the optimistic bubble, in one render.
		expect(snapshots.at(-1)?.messageIds).toEqual(["sent-1"]);
		expect(snapshots.at(-1)?.isDispatching).toBe(false);
	});

	it("retires the optimistic bubble when the stream echoes it mid-send", async () => {
		const deferredSend = createDeferred<{ ok: boolean; chatMessage?: ClineChatMessage | null }>();
		const echo: ClineChatMessage = { id: "server-1", role: "user", content: "Hello", createdAt: 3 };
		const snapshots: HookSnapshot[] = [];
		const renderHarness = (incomingMessage: ClineChatMessage | null) =>
			root.render(
				<HookHarness
					taskId="task-1"
					onSendMessage={() => deferredSend.promise}
					onLoadMessages={async () => []}
					incomingMessage={incomingMessage}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);

		await act(async () => {
			renderHarness(null);
			await Promise.resolve();
		});

		let sendPromise: Promise<boolean> | undefined;
		await act(async () => {
			sendPromise = snapshots.at(-1)?.sendMessage("Hello");
			await Promise.resolve();
		});

		await act(async () => {
			renderHarness(echo);
			await Promise.resolve();
		});

		// The runtime's copy arrives before the send resolves; the bubble must not sit beside it.
		expect(snapshots.at(-1)?.messageIds).toEqual(["server-1"]);

		await act(async () => {
			deferredSend.resolve({ ok: true, chatMessage: echo });
			await sendPromise;
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["server-1"]);
	});

	it("drops the optimistic bubble when the send fails", async () => {
		const onSendMessage = vi.fn(async () => ({ ok: false, message: "Boom" }));
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onSendMessage={onSendMessage}
					onLoadMessages={async () => []}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			await snapshots.at(-1)?.sendMessage("Hello");
		});

		// A turn that never reached the runtime must not linger as if it had.
		expect(snapshots.at(-1)?.messageIds).toEqual([]);
		expect(snapshots.at(-1)?.error).toBe("Boom");
	});

	it("does not show an optimistic bubble for the clear command", async () => {
		const onSendMessage = vi.fn(async () => ({ ok: true }));
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					onSendMessage={onSendMessage}
					onLoadMessages={async () => []}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			await snapshots.at(-1)?.sendMessage("/clear");
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "/clear");
		expect(snapshots.at(-1)?.messageIds).toEqual([]);
	});

	it("shows a transcript already seen again without asking for its history", async () => {
		const history: ClineChatMessage[] = [
			{ id: "turn-1", role: "user", content: "First", createdAt: 1 },
			{ id: "reply-1", role: "assistant", content: "Done", createdAt: 2 },
		];
		const onLoadMessages = vi.fn(async (taskId: string) =>
			taskId === "task-1"
				? history
				: [{ id: `${taskId}-message`, role: "user" as const, content: "Other", createdAt: 3 }],
		);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					projectId="project-a"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});
		expect(onLoadMessages).toHaveBeenCalledTimes(1);

		// Leave the task, then come back to it: the second visit is served from the cache, so the
		// transcript never pays for the history read again.
		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-2"
					projectId="project-a"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});
		expect(onLoadMessages).toHaveBeenCalledTimes(2);
		expect(snapshots.at(-1)?.messageIds).toEqual(["task-2-message"]);

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					projectId="project-a"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(onLoadMessages).toHaveBeenCalledTimes(2);
		expect(snapshots.at(-1)?.messageIds).toEqual(["turn-1", "reply-1"]);
		expect(snapshots.at(-1)?.isLoadingHistory).toBe(false);
	});

	it("re-reads history for a cached task when its summary moved on", async () => {
		const cachedHistory: ClineChatMessage[] = [
			{ id: "old-reply", role: "assistant", content: "Older", createdAt: 1 },
		];
		const newerHistory: ClineChatMessage[] = [
			...cachedHistory,
			{ id: "new-reply", role: "assistant", content: "Newer", createdAt: 2 },
		];
		const followedLoad = createDeferred<ClineChatMessage[] | null>();
		let deferTaskOneLoad = false;
		const onLoadMessages = vi.fn(async (taskId: string) => {
			if (taskId !== "task-1") {
				return [{ id: "other-task", role: "user" as const, content: "Other", createdAt: 9 }];
			}
			return deferTaskOneLoad ? followedLoad.promise : cachedHistory;
		});
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					projectId="project-a"
					historyUpdatedAt={1_000}
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});
		expect(snapshots.at(-1)?.messageIds).toEqual(["old-reply"]);

		// Away from the task, and back: the stamp moved, so a turn ran while it was not on screen. The
		// cached tail is shown at once and refreshed in the background instead of being left stale.
		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-2"
					projectId="project-a"
					historyUpdatedAt={1_000}
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});
		deferTaskOneLoad = true;

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					projectId="project-a"
					historyUpdatedAt={2_000}
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(onLoadMessages).toHaveBeenCalledTimes(3);
		expect(snapshots.at(-1)?.messageIds).toEqual(["old-reply"]);

		await act(async () => {
			deferTaskOneLoad = false;
			followedLoad.resolve(newerHistory);
			await followedLoad.promise;
			await Promise.resolve();
		});

		expect(snapshots.at(-1)?.messageIds).toEqual(["old-reply", "new-reply"]);
	});

	it("re-reads history after the runtime cleared the cached chat", async () => {
		const beforeClear: ClineChatMessage[] = [{ id: "before", role: "assistant", content: "Before", createdAt: 1 }];
		const afterClear: ClineChatMessage[] = [{ id: "after", role: "assistant", content: "After", createdAt: 2 }];
		const onLoadMessages = vi
			.fn<() => Promise<ClineChatMessage[] | null>>()
			.mockResolvedValueOnce(beforeClear)
			.mockResolvedValue(afterClear);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					projectId="project-a"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});
		expect(snapshots.at(-1)?.messageIds).toEqual(["before"]);

		// The runtime discarded the conversation (`/clear`, a prong switch, a restore from Done). The
		// cached copy describes a conversation that no longer exists, so it must not be served.
		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					projectId="project-a"
					onLoadMessages={onLoadMessages}
					incomingMessages={[]}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(onLoadMessages).toHaveBeenCalledTimes(2);
		expect(snapshots.at(-1)?.messageIds).toEqual(["after"]);
	});

	it("keeps two projects' transcripts apart", async () => {
		const onLoadMessages = vi.fn(async (taskId: string) => [
			{ id: `${taskId}-message`, role: "assistant" as const, content: taskId, createdAt: 1 },
		]);
		const snapshots: HookSnapshot[] = [];

		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					projectId="project-a"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});
		expect(snapshots.at(-1)?.messageIds).toEqual(["task-1-message"]);

		// Same task id, another project: the id alone is not a key.
		await act(async () => {
			root.render(
				<HookHarness
					taskId="task-1"
					projectId="project-b"
					onLoadMessages={onLoadMessages}
					onSnapshot={(snapshot) => snapshots.push(snapshot)}
				/>,
			);
			await Promise.resolve();
		});

		expect(onLoadMessages).toHaveBeenCalledTimes(2);
	});
});
