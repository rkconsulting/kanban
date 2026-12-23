import { act, createRef, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClineAgentChatPanel, type ClineAgentChatPanelHandle } from "@/components/detail-panels/cline-agent-chat-panel";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";
import type { RuntimeTaskHookActivity, RuntimeTaskSessionSummary } from "@/runtime/types";
import { resetWorkspaceMetadataStore, setTaskWorkspaceSnapshot } from "@/stores/workspace-metadata-store";

function createSummary(
	state: RuntimeTaskSessionSummary["state"],
	latestHookActivity: RuntimeTaskHookActivity | null = null,
	overrides: Partial<RuntimeTaskSessionSummary> = {},
): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state,
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: Date.now(),
		updatedAt: Date.now(),
		lastOutputAt: Date.now(),
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
		...overrides,
	};
}

function renderPanel(root: Root, panel: ReactElement): void {
	root.render(<TooltipProvider>{panel}</TooltipProvider>);
}

function getMessageList(container: HTMLElement): HTMLDivElement {
	const messageList = container.querySelector("div.overflow-y-auto");
	expect(messageList).toBeInstanceOf(HTMLDivElement);
	if (!(messageList instanceof HTMLDivElement)) {
		throw new Error("Expected chat message list.");
	}
	return messageList;
}

function getActionRowButton(container: HTMLElement, label: string): HTMLButtonElement {
	const button = Array.from(container.querySelectorAll("button")).find(
		(candidate) => candidate.textContent?.trim() === label,
	);
	expect(button).toBeInstanceOf(HTMLButtonElement);
	if (!(button instanceof HTMLButtonElement)) {
		throw new Error(`Expected action-row button "${label}".`);
	}
	return button;
}

function mockScrollMetrics(
	element: HTMLDivElement,
	initialValues: { scrollHeight: number; clientHeight: number; scrollTop: number },
): {
	getScrollTop: () => number;
	setScrollHeight: (value: number) => void;
	setScrollTop: (value: number) => void;
} {
	let currentScrollHeight = initialValues.scrollHeight;
	const currentClientHeight = initialValues.clientHeight;
	let currentScrollTop = initialValues.scrollTop;

	Object.defineProperty(element, "scrollHeight", {
		configurable: true,
		get: () => currentScrollHeight,
	});
	Object.defineProperty(element, "clientHeight", {
		configurable: true,
		get: () => currentClientHeight,
	});
	Object.defineProperty(element, "scrollTop", {
		configurable: true,
		get: () => currentScrollTop,
		set: (value: number) => {
			currentScrollTop = value;
		},
	});

	return {
		getScrollTop: () => currentScrollTop,
		setScrollHeight: (value: number) => {
			currentScrollHeight = value;
		},
		setScrollTop: (value: number) => {
			currentScrollTop = value;
		},
	};
}

describe("ClineAgentChatPanel", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		resetWorkspaceMetadataStore();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		vi.restoreAllMocks();
		act(() => {
			root.unmount();
		});
		resetWorkspaceMetadataStore();
		container.remove();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	it("renders reasoning and tool messages with specialized UI", async () => {
		const messages: ClineChatMessage[] = [
			{
				id: "reasoning-1",
				role: "reasoning",
				content: "Thinking through the next edit",
				createdAt: 1,
			},
			{
				id: "tool-1",
				role: "tool",
				content: [
					"Tool: Read",
					"Input:",
					'{"file":"src/index.ts"}',
					"Output:",
					'{"ok":true}',
					"Duration: 21ms",
				].join("\n"),
				createdAt: 2,
				meta: {
					hookEventName: "tool_call_start",
					toolName: "Read",
					streamType: "tool",
				},
			},
		];

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel taskId="task-1" summary={null} onLoadMessages={async () => messages} />,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("Reasoning");
		expect(container.textContent).not.toContain("Thinking through the next edit");

		const reasoningToggle = Array.from(container.querySelectorAll("button")).find((button) =>
			button.textContent?.includes("Reasoning"),
		);
		expect(reasoningToggle).toBeInstanceOf(HTMLButtonElement);
		if (!(reasoningToggle instanceof HTMLButtonElement)) {
			throw new Error("Expected reasoning toggle button");
		}
		await act(async () => {
			reasoningToggle.click();
		});

		expect(container.textContent).toContain("Thinking through the next edit");
		expect(container.textContent).toContain("Read");
		expect(container.textContent).toContain("src/index.ts");
		expect(container.textContent).not.toContain("Input");
		expect(container.textContent).not.toContain("Output");
		expect(container.textContent).not.toContain("21ms");

		const toolToggle = Array.from(container.querySelectorAll("button")).find((button) =>
			button.textContent?.includes("Read"),
		);
		expect(toolToggle).toBeInstanceOf(HTMLButtonElement);
		if (!(toolToggle instanceof HTMLButtonElement)) {
			throw new Error("Expected tool toggle button");
		}

		await act(async () => {
			toolToggle.click();
		});

		expect(container.textContent).toContain("Output");
		expect(container.textContent).toContain('{"ok":true}');
	});

	it("keeps completed reasoning collapsed after the stream finishes", async () => {
		const onLoadMessages = vi.fn(async () => []);
		const streamingReasoningMessage: ClineChatMessage = {
			id: "reasoning-1",
			role: "reasoning",
			content: "Thinking through the next edit",
			createdAt: 1,
			meta: {
				hookEventName: "reasoning_delta",
				streamType: "reasoning",
			},
		};
		const completedReasoningMessage: ClineChatMessage = {
			...streamingReasoningMessage,
			meta: {
				hookEventName: "reasoning_end",
				streamType: "reasoning",
			},
		};

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running")}
					onLoadMessages={onLoadMessages}
					incomingMessage={streamingReasoningMessage}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("Thinking through the next edit");

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running")}
					onLoadMessages={onLoadMessages}
					incomingMessage={completedReasoningMessage}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).not.toContain("Thinking through the next edit");

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("awaiting_review")}
					onLoadMessages={onLoadMessages}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).not.toContain("Thinking through the next edit");
	});

	it("shows the activity line while the session is running", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel taskId="task-1" summary={createSummary("running")} onLoadMessages={async () => []} />,
			);
			await Promise.resolve();
		});

		const activitySpinner = container.querySelector('[data-testid="cline-agent-activity-spinner"]');
		expect(activitySpinner?.textContent).toMatch(/[⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏]/u);
		expect(container.textContent).toContain("Thinking…");
		expect(container.textContent).not.toContain("Cline chat");
	});

	it("offers a queue button while the agent runs, without freezing the composer", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running")}
					onSendMessage={async () => ({ ok: true })}
				/>,
			);
			await Promise.resolve();
		});

		const queueButton = getActionRowButton(container, "Queue");
		expect(queueButton.getAttribute("aria-pressed")).toBe("false");
		// Arming a queue is a mode, not a lock: the box and Send stay exactly as they were.
		expect(container.querySelector("textarea")?.disabled).toBe(false);
	});

	it("shows Unqueue once the runtime has the message armed", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running", null, { queuedTurnAt: 1_700_000_000_000 })}
					onSendMessage={async () => ({ ok: true })}
				/>,
			);
			await Promise.resolve();
		});

		expect(getActionRowButton(container, "Unqueue").getAttribute("aria-pressed")).toBe("true");
		expect(container.querySelector("textarea")?.disabled).toBe(false);
	});

	it("renders no footer band at all when nothing is running", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel taskId="task-1" summary={createSummary("idle")} onLoadMessages={async () => []} />,
			);
			await Promise.resolve();
		});

		// An empty footer band used to reserve 12px of dead space above the composer.
		expect(container.querySelector('[data-testid="cline-chat-footer"]')).toBeNull();
		expect(container.querySelector('[data-testid="cline-agent-activity-spinner"]')).toBeNull();
	});

	it("shows a two-line loading panel while the transcript history is loading", async () => {
		const neverResolving = new Promise<ClineChatMessage[] | null>(() => {});

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel taskId="task-1" summary={null} onLoadMessages={() => neverResolving} />,
			);
			await Promise.resolve();
		});

		// The loader is debounced (useStableLoading), so it appears after a short delay rather
		// than flickering on every task open.
		await vi.waitFor(() => {
			expect(container.textContent).toContain("Loading transcript…");
		});
		expect(container.textContent).toContain("Fetching this task's conversation history");
	});

	it("shows a compact warning below the composer when the session has a warning", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={{
						...createSummary("running"),
						warningMessage:
							'Failed to load MCP server "linear": MCP server "linear" requires OAuth authorization.',
					}}
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain('Failed to load MCP server "linear"');
	});

	it("renders a chat-level out-of-credits notice when credit-limit metadata is present", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary(
						"awaiting_review",
						{
							activityText: "Agent error: 402 Insufficient balance",
							toolName: null,
							toolInputSummary: null,
							finalMessage: "402 Insufficient balance. Your Cline Credits balance is $0.00",
							hookEventName: "agent_error",
							notificationType: "credit_limit",
							source: "cline-sdk",
						},
						{ reviewReason: "error" },
					)}
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		await vi.waitFor(() => {
			const buyCreditsLink = container.querySelector('a[href="https://app.cline.bot/"]');
			expect(buyCreditsLink).toBeInstanceOf(HTMLAnchorElement);
		});
		expect(container.textContent).toContain("Out of Cline credits.");
	});

	it("shows out-of-credits notice after interrupted state when credit-limit metadata persists", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary(
						"interrupted",
						{
							activityText: "Agent error: 402 Insufficient balance",
							toolName: null,
							toolInputSummary: null,
							finalMessage: "402 Insufficient balance. Your Cline Credits balance is $0.00",
							hookEventName: "agent_end",
							notificationType: "credit_limit",
							source: "cline-sdk",
						},
						{ reviewReason: "interrupted" },
					)}
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		await vi.waitFor(() => {
			const buyCreditsLink = container.querySelector('a[href="https://app.cline.bot/"]');
			expect(buyCreditsLink).toBeInstanceOf(HTMLAnchorElement);
		});
	});

	it("renders user message images inline without a task header", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running")}
					onLoadMessages={async () => [
						{
							id: "msg-1",
							role: "user",
							content: "Please inspect this screenshot",
							images: [
								{
									id: "img-1",
									data: "abc123",
									mimeType: "image/png",
									name: "error.png",
								},
							],
							createdAt: 1,
						},
					]}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("Please inspect this screenshot");
		expect(container.textContent).toContain("error.png");
		expect(container.textContent).not.toContain("Task images");
		const image = container.querySelector('img[alt="error.png"]');
		expect(image).toBeInstanceOf(HTMLImageElement);
	});

	it("keeps the message list pinned to the bottom while new content streams in", async () => {
		const initialMessages: ClineChatMessage[] = [
			{
				id: "assistant-1",
				role: "assistant",
				content: "First reply",
				createdAt: 1,
			},
		];
		const incomingMessage: ClineChatMessage = {
			id: "assistant-2",
			role: "assistant",
			content: "Second reply",
			createdAt: 2,
		};

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel taskId="task-1" summary={null} onLoadMessages={async () => initialMessages} />,
			);
			await Promise.resolve();
		});

		const messageList = getMessageList(container);
		const scroll = mockScrollMetrics(messageList, {
			scrollHeight: 200,
			clientHeight: 100,
			scrollTop: 100,
		});
		scroll.setScrollHeight(260);

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={null}
					onLoadMessages={async () => initialMessages}
					incomingMessage={incomingMessage}
				/>,
			);
			await Promise.resolve();
		});

		expect(scroll.getScrollTop()).toBe(260);
	});

	it("keeps the message list pinned while the last message keeps streaming", async () => {
		const streamingMessage: ClineChatMessage = {
			id: "assistant-1",
			role: "assistant",
			content: "First reply",
			createdAt: 1,
		};

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={null}
					onLoadMessages={async () => []}
					incomingMessage={streamingMessage}
				/>,
			);
			await Promise.resolve();
		});

		const messageList = getMessageList(container);
		const scroll = mockScrollMetrics(messageList, {
			scrollHeight: 200,
			clientHeight: 100,
			scrollTop: 100,
		});
		// Deltas grow the message already on screen, so the bottom moves without the
		// transcript ever seeing a new message.
		scroll.setScrollHeight(460);

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={null}
					onLoadMessages={async () => []}
					incomingMessage={{ ...streamingMessage, content: "First reply, now much longer" }}
				/>,
			);
			await Promise.resolve();
		});

		expect(scroll.getScrollTop()).toBe(460);
	});

	it("stops auto-scroll while the user is reading older messages and re-enables it at the bottom", async () => {
		const initialMessages: ClineChatMessage[] = [
			{
				id: "assistant-1",
				role: "assistant",
				content: "First reply",
				createdAt: 1,
			},
		];
		const secondMessage: ClineChatMessage = {
			id: "assistant-2",
			role: "assistant",
			content: "Second reply",
			createdAt: 2,
		};
		const thirdMessage: ClineChatMessage = {
			id: "assistant-3",
			role: "assistant",
			content: "Third reply",
			createdAt: 3,
		};

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel taskId="task-1" summary={null} onLoadMessages={async () => initialMessages} />,
			);
			await Promise.resolve();
		});

		const messageList = getMessageList(container);
		const scroll = mockScrollMetrics(messageList, {
			scrollHeight: 200,
			clientHeight: 100,
			scrollTop: 100,
		});

		scroll.setScrollTop(20);
		await act(async () => {
			messageList.dispatchEvent(new Event("scroll", { bubbles: true }));
			await Promise.resolve();
		});

		scroll.setScrollHeight(260);
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={null}
					onLoadMessages={async () => initialMessages}
					incomingMessage={secondMessage}
				/>,
			);
			await Promise.resolve();
		});

		expect(scroll.getScrollTop()).toBe(20);

		scroll.setScrollTop(160);
		await act(async () => {
			messageList.dispatchEvent(new Event("scroll", { bubbles: true }));
			await Promise.resolve();
		});

		scroll.setScrollHeight(320);
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={null}
					onLoadMessages={async () => initialMessages}
					incomingMessage={thirdMessage}
				/>,
			);
			await Promise.resolve();
		});

		expect(scroll.getScrollTop()).toBe(320);
	});

	it("says the agent is replying while assistant text streams", async () => {
		const messages: ClineChatMessage[] = [
			{
				id: "assistant-1",
				role: "assistant",
				content: "Streaming reply",
				createdAt: 1,
			},
		];

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running", {
						activityText: "Agent active",
						toolName: null,
						toolInputSummary: null,
						finalMessage: null,
						hookEventName: "assistant_delta",
						notificationType: null,
						source: "cline-sdk",
					})}
					onLoadMessages={async () => messages}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("Streaming reply");
		expect(container.textContent).toContain("Replying…");
		// Streaming text is not a thinking plateau — that was the whole point of the phase split.
		expect(container.textContent).not.toContain("Thinking…");
	});

	it("names the tool in flight instead of claiming the agent is thinking", async () => {
		const messages: ClineChatMessage[] = [
			{
				id: "tool-1",
				role: "tool",
				content: ["Tool: Read", "Input:", '{"file":"src/index.ts"}'].join("\n"),
				createdAt: 1,
				meta: {
					hookEventName: "tool_call_start",
					toolName: "Read",
					streamType: "tool",
				},
			},
		];

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running", {
						activityText: "Using Read",
						toolName: "Read",
						toolInputSummary: null,
						finalMessage: null,
						hookEventName: "tool_call",
						notificationType: null,
						source: "cline-sdk",
					})}
					onLoadMessages={async () => messages}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("Read");
		expect(container.textContent).toContain("Using Read");
		expect(container.textContent).not.toContain("Thinking…");
	});

	it("names compaction while the runtime rewrites the conversation", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running", {
						activityText:
							"Compacting conversation to stay within the model's context limit (123k of 200k tokens)…",
						toolName: null,
						toolInputSummary: null,
						finalMessage: null,
						hookEventName: "auto_compaction",
						notificationType: null,
						source: "cline-sdk",
					})}
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		// The token sentence lives in the transcript; the footer stays one short line.
		expect(container.textContent).toContain("Compacting context…");
		expect(container.textContent).not.toContain("123k of 200k");
	});

	it("renders assistant markdown including fenced code blocks", async () => {
		const messages: ClineChatMessage[] = [
			{
				id: "assistant-1",
				role: "assistant",
				content: "Here is code:\n```ts\nconst value = 1;\n```",
				createdAt: 1,
			},
		];

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel taskId="task-1" summary={null} onLoadMessages={async () => messages} />,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("Here is code:");
		expect(container.textContent).toContain("const value = 1;");
		expect(container.querySelector("pre code")).toBeTruthy();
	});

	it("applies wrapping styles to inline code in assistant markdown", async () => {
		const messages: ClineChatMessage[] = [
			{
				id: "assistant-1",
				role: "assistant",
				content: "Use `averylongidentifierwithnobreakpointswhatsoever1234567890` here.",
				createdAt: 1,
			},
		];

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel taskId="task-1" summary={null} onLoadMessages={async () => messages} />,
			);
			await Promise.resolve();
		});

		const inlineCode = container.querySelector("p code");
		expect(inlineCode).toBeInstanceOf(HTMLElement);
		expect(inlineCode?.className).toContain("whitespace-pre-wrap");
		expect(inlineCode?.className).toContain("break-all");
	});

	it("autofocuses the composer, grows it, sends on enter, and cancels on escape", async () => {
		const onSendMessage = vi.fn(async () => ({
			ok: true,
			chatMessage: {
				id: "sent-1",
				role: "user" as const,
				content: "Ship it",
				createdAt: 2,
			},
		}));
		const onCancelTurn = vi.fn(async () => ({ ok: true }));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running")}
					onLoadMessages={async () => []}
					onSendMessage={onSendMessage}
					onCancelTurn={onCancelTurn}
				/>,
			);
			await Promise.resolve();
		});

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}

		expect(document.activeElement).toBe(textarea);
		expect(textarea.getAttribute("rows")).toBe("1");
		expect(container.textContent).toContain("Select model");
		const sendButton = container.querySelector('button[aria-label="Cancel request"]');
		expect(sendButton).toBeInstanceOf(HTMLButtonElement);
		if (!(sendButton instanceof HTMLButtonElement)) {
			throw new Error("Expected composer action button");
		}
		expect(sendButton.disabled).toBe(false);

		Object.defineProperty(textarea, "scrollHeight", {
			configurable: true,
			value: 96,
		});

		await act(async () => {
			const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
			if (!valueSetter) {
				throw new Error("Expected textarea value setter");
			}
			valueSetter.call(textarea, "Ship it");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
		});

		expect(textarea.style.height).toBe("96px");
		expect(sendButton.disabled).toBe(false);

		await act(async () => {
			textarea.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Enter",
					bubbles: true,
					cancelable: true,
				}),
			);
			await Promise.resolve();
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Ship it", { mode: "act" });

		await act(async () => {
			textarea.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Escape",
					bubbles: true,
					cancelable: true,
				}),
			);
			await Promise.resolve();
		});

		expect(onCancelTurn).toHaveBeenCalledWith("task-1");
	});

	it("keeps the send button a send button while the agent owns the turn", async () => {
		const onSendMessage = vi.fn(async () => ({
			ok: true,
			chatMessage: {
				id: "sent-mid-turn",
				role: "user" as const,
				content: "Also check the config",
				createdAt: 2,
			},
		}));
		const onCancelTurn = vi.fn(async () => ({ ok: true }));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running")}
					onLoadMessages={async () => []}
					onSendMessage={onSendMessage}
					onCancelTurn={onCancelTurn}
				/>,
			);
			await Promise.resolve();
		});

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}
		// An empty draft leaves the button as the Pause escape hatch.
		expect(container.querySelector('button[aria-label="Cancel request"]')).toBeInstanceOf(HTMLButtonElement);

		await act(async () => {
			const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
			if (!valueSetter) {
				throw new Error("Expected textarea value setter");
			}
			valueSetter.call(textarea, "Also check the config");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
		});

		// Typing must not turn the button into Pause: that would stop the turn and drop the message.
		expect(container.querySelector('button[aria-label="Cancel request"]')).toBeNull();
		const sendButton = container.querySelector('button[aria-label="Send message"]');
		expect(sendButton).toBeInstanceOf(HTMLButtonElement);
		if (!(sendButton instanceof HTMLButtonElement)) {
			throw new Error("Expected composer send button");
		}

		await act(async () => {
			sendButton.click();
			await Promise.resolve();
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Also check the config", { mode: "act" });
		expect(onCancelTurn).not.toHaveBeenCalled();
	});

	it("moves the typed message into the transcript before the send resolves", async () => {
		let settleSend: (result: { ok: boolean }) => void = () => {};
		const sendPromise = new Promise<{ ok: boolean }>((resolve) => {
			settleSend = resolve;
		});

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle")}
					onLoadMessages={async () => []}
					onSendMessage={() => sendPromise}
				/>,
			);
			await Promise.resolve();
		});

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}

		await act(async () => {
			const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
			if (!valueSetter) {
				throw new Error("Expected textarea value setter");
			}
			valueSetter.call(textarea, "Ship it");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
		});

		const sendButton = container.querySelector('button[aria-label="Send message"]');
		expect(sendButton).toBeInstanceOf(HTMLButtonElement);

		await act(async () => {
			(sendButton as HTMLButtonElement).click();
			await Promise.resolve();
		});

		// The runtime has not answered yet, but the user's turn is already where they look for it.
		expect(textarea.value).toBe("");
		expect(container.textContent).toContain("Ship it");
		// The session is being started, not thinking: nothing has reached a model yet.
		expect(container.textContent).toContain("Starting session…");

		await act(async () => {
			settleSend({ ok: true });
			await sendPromise;
			await Promise.resolve();
		});
	});

	const interruptedTranscript: ClineChatMessage[] = [
		{ id: "assistant-1", role: "assistant", content: "Stopped mid-edit.", createdAt: 1 },
	];

	it("offers Continue for an interrupted turn and sends the canned prompt", async () => {
		const onSendMessage = vi.fn(async () => ({ ok: true }));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle")}
					onLoadMessages={async () => interruptedTranscript}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		const continueButton = container.querySelector('button[aria-label="Continue task"]');
		expect(continueButton).toBeInstanceOf(HTMLButtonElement);
		if (!(continueButton instanceof HTMLButtonElement)) {
			throw new Error("Expected composer continue button");
		}
		expect(continueButton.textContent).toBe("Continue");
		expect(continueButton.disabled).toBe(false);
		// One fixed box for all three labels, so the pill cannot jump between states.
		expect(continueButton.classList.contains("min-w-44")).toBe(true);

		await act(async () => {
			continueButton.click();
			await Promise.resolve();
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Continue pls, your last turn was interrupted", {
			mode: "act",
		});
	});

	it("continues on Enter from the empty composer, matching the button", async () => {
		const onSendMessage = vi.fn(async () => ({ ok: true }));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle")}
					onLoadMessages={async () => interruptedTranscript}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}

		await act(async () => {
			textarea.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
			await Promise.resolve();
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Continue pls, your last turn was interrupted", {
			mode: "act",
		});
	});

	it("uses its own continue wording for a failed turn", async () => {
		const onSendMessage = vi.fn(async () => ({ ok: true }));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("failed")}
					onLoadMessages={async () => interruptedTranscript}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		const continueButton = container.querySelector('button[aria-label="Continue task"]');
		expect(continueButton).toBeInstanceOf(HTMLButtonElement);
		if (!(continueButton instanceof HTMLButtonElement)) {
			throw new Error("Expected composer continue button");
		}

		await act(async () => {
			continueButton.click();
			await Promise.resolve();
		});

		expect(onSendMessage).toHaveBeenCalledWith(
			"task-1",
			"Continue pls, your last turn failed — pick up where you stopped.",
			{ mode: "act" },
		);
	});

	it("turns the Continue button back into Send as soon as the user types", async () => {
		const onSendMessage = vi.fn(async () => ({ ok: true }));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle")}
					onLoadMessages={async () => interruptedTranscript}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}

		await act(async () => {
			const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
			if (!valueSetter) {
				throw new Error("Expected textarea value setter");
			}
			valueSetter.call(textarea, "Keep going with the tests");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
		});

		expect(container.querySelector('button[aria-label="Continue task"]')).toBeNull();
		const sendButton = container.querySelector('button[aria-label="Send message"]');
		expect(sendButton).toBeInstanceOf(HTMLButtonElement);
		if (!(sendButton instanceof HTMLButtonElement)) {
			throw new Error("Expected composer send button");
		}

		await act(async () => {
			sendButton.click();
			await Promise.resolve();
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Keep going with the tests", { mode: "act" });
	});

	it("does not offer Continue for a finished turn or a session with no transcript", async () => {
		const onSendMessage = vi.fn(async () => ({ ok: true }));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("awaiting_review")}
					onLoadMessages={async () => interruptedTranscript}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.querySelector('button[aria-label="Continue task"]')).toBeNull();
		const sendButton = container.querySelector('button[aria-label="Send message"]');
		expect(sendButton).toBeInstanceOf(HTMLButtonElement);
		expect((sendButton as HTMLButtonElement).disabled).toBe(true);

		// A fresh session (or one right after `/clear`) is idle too, with nothing to continue.
		// A different task id remounts the transcript, which is what a fresh session really is.
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-2"
					summary={createSummary("idle", null, { taskId: "task-2" })}
					onLoadMessages={async () => []}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.querySelector('button[aria-label="Continue task"]')).toBeNull();
	});

	it("defaults the composer mode from the task and sends using the selected mode", async () => {
		const onSendMessage = vi.fn(async () => ({
			ok: true,
			chatMessage: {
				id: "sent-2",
				role: "user" as const,
				content: "Investigate",
				createdAt: 2,
			},
		}));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle")}
					defaultMode="plan"
					onLoadMessages={async () => []}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}

		const planToggle = Array.from(container.querySelectorAll('button[role="tab"]')).find((button) =>
			button.textContent?.includes("Plan"),
		);
		expect(planToggle?.getAttribute("aria-selected")).toBe("true");

		await act(async () => {
			const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
			if (!valueSetter) {
				throw new Error("Expected textarea value setter");
			}
			valueSetter.call(textarea, "Investigate");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
		});

		const sendButton = container.querySelector('button[aria-label="Send message"]');
		expect(sendButton).toBeInstanceOf(HTMLButtonElement);
		if (!(sendButton instanceof HTMLButtonElement)) {
			throw new Error("Expected composer send button");
		}

		await act(async () => {
			sendButton.click();
			await Promise.resolve();
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Investigate", { mode: "plan" });
	});

	it("restores the previously selected mode when switching back to a task", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle")}
					defaultMode="act"
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		const planButton = Array.from(container.querySelectorAll('button[role="tab"]')).find((button) =>
			button.textContent?.includes("Plan"),
		);
		expect(planButton).toBeInstanceOf(HTMLButtonElement);
		if (!(planButton instanceof HTMLButtonElement)) {
			throw new Error("Expected plan mode toggle");
		}

		await act(async () => {
			planButton.click();
			await Promise.resolve();
		});
		expect(planButton.getAttribute("aria-selected")).toBe("true");

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-2"
					summary={createSummary("idle", null, { taskId: "task-2" })}
					defaultMode="act"
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle")}
					defaultMode="act"
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		const restoredPlanButton = Array.from(container.querySelectorAll('button[role="tab"]')).find((button) =>
			button.textContent?.includes("Plan"),
		);
		expect(restoredPlanButton?.getAttribute("aria-selected")).toBe("true");
	});

	it("appends review comments into the composer draft through the panel handle", async () => {
		const panelRef = createRef<ClineAgentChatPanelHandle>();

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					ref={panelRef}
					taskId="task-1"
					summary={createSummary("idle")}
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}

		await act(async () => {
			const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
			if (!valueSetter) {
				throw new Error("Expected textarea value setter");
			}
			valueSetter.call(textarea, "Keep this");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
		});

		await act(async () => {
			panelRef.current?.appendToDraft("src/example.ts:4 | value\n> Add tests");
			await Promise.resolve();
		});

		expect(textarea.value).toBe("Keep this\n\nsrc/example.ts:4 | value\n> Add tests");
	});

	it("sends review comments through the panel handle without overwriting the draft", async () => {
		const panelRef = createRef<ClineAgentChatPanelHandle>();
		const onSendMessage = vi.fn(async () => ({
			ok: true,
			chatMessage: {
				id: "sent-review-comments",
				role: "user" as const,
				content: "src/example.ts:8 | done\n> Ship this",
				createdAt: 2,
			},
		}));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					ref={panelRef}
					taskId="task-1"
					summary={createSummary("idle")}
					onLoadMessages={async () => []}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}

		await act(async () => {
			const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
			if (!valueSetter) {
				throw new Error("Expected textarea value setter");
			}
			valueSetter.call(textarea, "Keep acting");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
		});

		await act(async () => {
			await panelRef.current?.sendText("src/example.ts:8 | done\n> Ship this");
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "src/example.ts:8 | done\n> Ship this", { mode: "act" });
		expect(textarea.value).toBe("Keep acting");
	});

	it("toggles the composer mode with command shift a", async () => {
		const onSendMessage = vi.fn(async () => ({
			ok: true,
			chatMessage: {
				id: "sent-3",
				role: "user" as const,
				content: "Switch it",
				createdAt: 2,
			},
		}));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle")}
					onLoadMessages={async () => []}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}

		await act(async () => {
			textarea.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "A",
					metaKey: true,
					shiftKey: true,
					bubbles: true,
					cancelable: true,
				}),
			);
			await Promise.resolve();
		});

		await act(async () => {
			const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
			if (!valueSetter) {
				throw new Error("Expected textarea value setter");
			}
			valueSetter.call(textarea, "Switch it");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
		});

		const sendButton = container.querySelector('button[aria-label="Send message"]');
		expect(sendButton).toBeInstanceOf(HTMLButtonElement);
		if (!(sendButton instanceof HTMLButtonElement)) {
			throw new Error("Expected composer send button");
		}

		await act(async () => {
			sendButton.click();
			await Promise.resolve();
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Switch it", { mode: "plan" });
	});

	it("hides the composer mode toggle when requested", async () => {
		const onSendMessage = vi.fn(async () => ({
			ok: true,
			chatMessage: {
				id: "sent-4",
				role: "user" as const,
				content: "Keep acting",
				createdAt: 2,
			},
		}));

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle")}
					showComposerModeToggle={false}
					onLoadMessages={async () => []}
					onSendMessage={onSendMessage}
				/>,
			);
			await Promise.resolve();
		});

		expect(container.querySelector('[aria-label="Cline mode"]')).toBeNull();

		const textarea = container.querySelector("textarea");
		expect(textarea).toBeInstanceOf(HTMLTextAreaElement);
		if (!(textarea instanceof HTMLTextAreaElement)) {
			throw new Error("Expected composer textarea");
		}

		await act(async () => {
			textarea.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "A",
					metaKey: true,
					shiftKey: true,
					bubbles: true,
					cancelable: true,
				}),
			);
			await Promise.resolve();
		});

		await act(async () => {
			const valueSetter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
			if (!valueSetter) {
				throw new Error("Expected textarea value setter");
			}
			valueSetter.call(textarea, "Keep acting");
			textarea.dispatchEvent(new Event("input", { bubbles: true }));
			await Promise.resolve();
		});

		const sendButton = container.querySelector('button[aria-label="Send message"]');
		expect(sendButton).toBeInstanceOf(HTMLButtonElement);
		if (!(sendButton instanceof HTMLButtonElement)) {
			throw new Error("Expected composer send button");
		}

		await act(async () => {
			sendButton.click();
			await Promise.resolve();
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Keep acting", { mode: "act" });
	});

	it("keeps chat pinned to bottom when action footer appears", async () => {
		const messages: ClineChatMessage[] = [
			{
				id: "assistant-1",
				role: "assistant",
				content: "Done and ready for review.",
				createdAt: 1,
			},
		];
		setTaskWorkspaceSnapshot({
			taskId: "task-1",
			path: "/tmp/worktree",
			branch: "task-1",
			isDetached: false,
			headCommit: "abc1234",
			changedFiles: 2,
			additions: 3,
			deletions: 1,
		});

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("awaiting_review")}
					onLoadMessages={async () => messages}
					showActionRow={false}
				/>,
			);
			await Promise.resolve();
		});

		const messageList = getMessageList(container);
		const scroll = mockScrollMetrics(messageList, {
			scrollHeight: 200,
			clientHeight: 100,
			scrollTop: 100,
		});
		scroll.setScrollHeight(240);

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("awaiting_review")}
					onLoadMessages={async () => messages}
					onCommit={() => {}}
					onOpenPr={() => {}}
					onMoveToTrash={() => {}}
					showActionRow
				/>,
			);
			await Promise.resolve();
		});

		expect(scroll.getScrollTop()).toBe(240);
	});

	it("keeps action-row buttons visible when the review workspace is clean", async () => {
		setTaskWorkspaceSnapshot({
			taskId: "task-1",
			path: "/tmp/worktree",
			branch: "task-1",
			isDetached: false,
			headCommit: "def5678",
			changedFiles: 0,
			additions: 0,
			deletions: 0,
		});

		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("awaiting_review")}
					onLoadMessages={async () => []}
					onCommit={() => {}}
					onOpenPr={() => {}}
					onMoveToTrash={() => {}}
					showActionRow
				/>,
			);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("Commit + Push");
		expect(container.textContent).toContain("Open PR");
		expect(container.textContent).toContain("Create Project Memory");
		expect(container.textContent).toContain("Add to .clinerules");
		expect(container.textContent).toContain("Move Card To Done");
		expect(getActionRowButton(container, "Commit + Push").disabled).toBe(false);
		expect(getActionRowButton(container, "Open PR").disabled).toBe(false);
	});

	it("disables action-row buttons that have no handler instead of hiding them", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("awaiting_review")}
					onLoadMessages={async () => []}
					onSendMessage={async () => ({ ok: true })}
					showActionRow
				/>,
			);
			await Promise.resolve();
		});

		expect(getActionRowButton(container, "Commit + Push").disabled).toBe(true);
		expect(getActionRowButton(container, "Open PR").disabled).toBe(true);
		expect(getActionRowButton(container, "Move Card To Done").disabled).toBe(true);
		expect(getActionRowButton(container, "Create Project Memory").disabled).toBe(false);
	});

	it("greys out prompt actions while the agent owns the turn but keeps Move Card To Done usable", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("running")}
					onLoadMessages={async () => []}
					onSendMessage={async () => ({ ok: true })}
					onCancelTurn={async () => ({ ok: true })}
					onCommit={() => {}}
					onOpenPr={() => {}}
					onMoveToTrash={() => {}}
					showActionRow
				/>,
			);
			await Promise.resolve();
		});

		expect(getActionRowButton(container, "Commit + Push").disabled).toBe(true);
		expect(getActionRowButton(container, "Open PR").disabled).toBe(true);
		expect(getActionRowButton(container, "Create Project Memory").disabled).toBe(true);
		expect(getActionRowButton(container, "Add to .clinerules").disabled).toBe(true);
		expect(getActionRowButton(container, "Move Card To Done").disabled).toBe(false);
	});

	it("disables knowledge prompt buttons when the composer cannot send", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("awaiting_review")}
					onLoadMessages={async () => []}
					onCommit={() => {}}
					onOpenPr={() => {}}
					onMoveToTrash={() => {}}
					showActionRow
				/>,
			);
			await Promise.resolve();
		});

		expect(getActionRowButton(container, "Commit + Push").disabled).toBe(false);
		expect(getActionRowButton(container, "Create Project Memory").disabled).toBe(true);
		expect(getActionRowButton(container, "Add to .clinerules").disabled).toBe(true);
	});

	it("sits the context meter on the model chip's bottom edge", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle", null, {
						contextTokens: 42_000,
						contextWindowTokens: 200_000,
					})}
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		const chip = container.querySelector("#cline-chat-model-picker");
		expect(chip).toBeInstanceOf(HTMLButtonElement);
		if (!(chip instanceof HTMLButtonElement)) {
			throw new Error("Expected the composer model chip");
		}

		// The chip is an inline-flex button: a block wrapper would add baseline strut under it and
		// lift its bottom edge off the footer row's `items-end` line.
		const chipWrapper = chip.parentElement;
		expect(chipWrapper?.classList.contains("flex")).toBe(true);
		expect(chipWrapper?.parentElement?.classList.contains("items-end")).toBe(true);

		// The meter shares the chip's control height, so both bottom edges land together.
		// This summary reports no cost, so the cost pill renders nothing and the meter is the
		// chip's next sibling; the pill only ever sits between them.
		const meter = chipWrapper?.nextElementSibling;
		expect(meter?.classList.contains("h-6")).toBe(true);
		expect(meter?.classList.contains("items-center")).toBe(true);
		expect(meter?.textContent).toContain("42k/200k");
	});

	it("puts the compact cost pill beside the model chip, ahead of the meters", async () => {
		await act(async () => {
			renderPanel(
				root,
				<ClineAgentChatPanel
					taskId="task-1"
					summary={createSummary("idle", null, {
						contextTokens: 42_000,
						contextWindowTokens: 200_000,
						usage: {
							inputTokens: 10,
							outputTokens: 1,
							cacheReadTokens: 0,
							cacheWriteTokens: 0,
							totalCostUsd: 0.42,
						},
					})}
					onLoadMessages={async () => []}
				/>,
			);
			await Promise.resolve();
		});

		const chip = container.querySelector("#cline-chat-model-picker");
		const chipWrapper = chip?.parentElement;
		const row = chipWrapper?.parentElement;
		expect(row?.classList.contains("items-end")).toBe(true);

		// "Which model, at what cost" reads as one thought: the pill sits immediately after
		// the chip, in the same `h-6` box the chip and the meters occupy, and ahead of the
		// request-level readouts rather than closing them.
		const costPill = chipWrapper?.nextElementSibling;
		expect(costPill?.textContent).toBe("$0.42");
		expect(costPill?.classList.contains("h-6")).toBe(true);
		expect(costPill?.classList.contains("text-[11px]")).toBe(true);
		expect(costPill?.classList.contains("border-border")).toBe(true);

		const contextMeter = costPill?.nextElementSibling;
		expect(contextMeter?.classList.contains("h-6")).toBe(true);
		expect(contextMeter?.textContent).toContain("42k/200k");

		// A single separator splits the free space equally, so the row reads
		// "readouts | actions" instead of the action cluster owning an `ml-auto`.
		const separator = row?.querySelector('[aria-hidden="true"].mx-auto');
		expect(separator).toBeInstanceOf(HTMLElement);
		const actionCluster = separator?.nextElementSibling;
		expect(actionCluster?.classList.contains("ml-auto")).toBe(false);
		expect(actionCluster?.textContent).toContain("Send");
		// The pill itself is outside that cluster.
		expect(actionCluster?.querySelector('[title^="Task total:"]')).toBeNull();
	});
});
