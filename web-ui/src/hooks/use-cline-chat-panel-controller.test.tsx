import { act, useCallback, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useClineChatPanelController } from "@/hooks/use-cline-chat-panel-controller";
import type {
	RuntimeTaskHookActivity,
	RuntimeTaskImage,
	RuntimeTaskSessionMode,
	RuntimeTaskSessionSummary,
} from "@/runtime/types";
import { readComposerDraft, writeComposerDraft } from "@/storage/composer-draft-store";
import { LocalStorageKey } from "@/storage/local-storage-store";
import { resetWorkspaceMetadataStore, setTaskWorkspaceSnapshot } from "@/stores/workspace-metadata-store";

interface HookSnapshot {
	draft: string;
	messageIds: string[];
	lastMessageContent: string | null;
	canSend: boolean;
	canCancel: boolean;
	continuePrompt: string | null;
	showActionRow: boolean;
	agentActivityPhase: string | null;
	agentActivityLabel: string | null;
	showCancelAutomaticAction: boolean;
	setDraft: (draft: string) => void;
	handleSendDraft: (mode?: RuntimeTaskSessionMode, images?: RuntimeTaskImage[]) => Promise<boolean>;
}

function createSummary(
	state: RuntimeTaskSessionSummary["state"],
	overrides: Partial<RuntimeTaskSessionSummary> = {},
): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state,
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: Date.now(),
		lastOutputAt: Date.now(),
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
		...overrides,
	};
}

function createHookActivity(hookEventName: string): RuntimeTaskHookActivity {
	return {
		activityText: "Agent active",
		toolName: null,
		toolInputSummary: null,
		finalMessage: null,
		hookEventName,
		notificationType: null,
		source: "cline-sdk",
	};
}

function requireSnapshot(snapshot: HookSnapshot | null): HookSnapshot {
	if (!snapshot) {
		throw new Error("Expected hook snapshot.");
	}
	return snapshot;
}

function HookHarness({
	summary,
	showActionRow = true,
	onSendMessage,
	incomingMessages,
	incomingMessage,
	draftScope,
	onSnapshot,
}: {
	summary: RuntimeTaskSessionSummary | null;
	showActionRow?: boolean;
	draftScope?: string;
	onSendMessage?: (
		taskId: string,
		text: string,
		options?: { mode?: RuntimeTaskSessionMode; images?: RuntimeTaskImage[] },
	) => Promise<{
		ok: boolean;
		message?: string;
		chatMessage?: {
			id: string;
			role: "user" | "assistant" | "system" | "tool" | "reasoning" | "status";
			content: string;
			createdAt: number;
		} | null;
	}>;
	incomingMessage?: {
		id: string;
		role: "user" | "assistant" | "system" | "tool" | "reasoning" | "status";
		content: string;
		createdAt: number;
		meta?: {
			toolName?: string | null;
			hookEventName?: string | null;
			toolCallId?: string | null;
			streamType?: string | null;
		} | null;
	} | null;
	incomingMessages?:
		| {
				id: string;
				role: "user" | "assistant" | "system" | "tool" | "reasoning" | "status";
				content: string;
				createdAt: number;
				meta?: {
					toolName?: string | null;
					hookEventName?: string | null;
					toolCallId?: string | null;
					streamType?: string | null;
				} | null;
		  }[]
		| null;
	onSnapshot: (snapshot: HookSnapshot) => void;
}): null {
	const loadMessages = useCallback(async () => [], []);
	const handleCommit = useCallback(() => {}, []);
	const handleOpenPr = useCallback(() => {}, []);
	const handleMoveToTrash = useCallback(() => {}, []);
	const handleCancelAutomaticAction = useCallback(() => {}, []);
	const state = useClineChatPanelController({
		taskId: "task-1",
		draftScope,
		summary,
		onSendMessage,
		onLoadMessages: loadMessages,
		incomingMessages,
		incomingMessage,
		onCommit: handleCommit,
		onOpenPr: handleOpenPr,
		onMoveToTrash: handleMoveToTrash,
		onCancelAutomaticAction: handleCancelAutomaticAction,
		cancelAutomaticActionLabel: "Cancel auto review",
		showActionRow,
	});

	useEffect(() => {
		const lastMessage = state.messages.at(-1);
		onSnapshot({
			draft: state.draft,
			messageIds: state.messages.map((message) => message.id),
			lastMessageContent: lastMessage?.content ?? null,
			canSend: state.canSend,
			canCancel: state.canCancel,
			continuePrompt: state.continuePrompt,
			showActionRow: state.showActionRow,
			agentActivityPhase: state.agentActivity?.phase ?? null,
			agentActivityLabel: state.agentActivity?.label ?? null,
			showCancelAutomaticAction: state.showCancelAutomaticAction,
			setDraft: state.setDraft,
			handleSendDraft: state.handleSendDraft,
		});
	}, [onSnapshot, state]);

	return null;
}

describe("useClineChatPanelController", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		resetWorkspaceMetadataStore();
		window.localStorage.removeItem(LocalStorageKey.ComposerDrafts);
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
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

	it("clears the draft and appends the returned chat message after send", async () => {
		const onSendMessage = vi.fn(async () => ({
			ok: true,
			chatMessage: {
				id: "sent-1",
				role: "user" as const,
				content: "Ship it",
				createdAt: 2,
			},
		}));
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={null}
					onSendMessage={onSendMessage}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			requireSnapshot(latestSnapshot).setDraft("Ship it");
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).draft).toBe("Ship it");

		await act(async () => {
			await requireSnapshot(latestSnapshot).handleSendDraft("plan");
		});

		expect(onSendMessage).toHaveBeenCalledWith("task-1", "Ship it", { mode: "plan" });
		expect(requireSnapshot(latestSnapshot).draft).toBe("");
		expect(requireSnapshot(latestSnapshot).messageIds).toEqual(["sent-1"]);
		expect(requireSnapshot(latestSnapshot).lastMessageContent).toBe("Ship it");
	});

	it("derives footer and action flags from the panel inputs", async () => {
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("running")}
					onSendMessage={async () => ({ ok: true })}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).canSend).toBe(true);
		expect(requireSnapshot(latestSnapshot).canCancel).toBe(false);
		expect(requireSnapshot(latestSnapshot).showActionRow).toBe(true);
		// A running turn with no reported activity yet is waiting on the model.
		expect(requireSnapshot(latestSnapshot).agentActivityPhase).toBe("thinking");
		expect(requireSnapshot(latestSnapshot).agentActivityLabel).toBe("Thinking…");
		expect(requireSnapshot(latestSnapshot).showCancelAutomaticAction).toBe(true);
	});

	it("keeps the action row visible after the workspace becomes clean", async () => {
		let latestSnapshot: HookSnapshot | null = null;
		setTaskWorkspaceSnapshot({
			taskId: "task-1",
			path: "/tmp/worktree",
			branch: "task-1",
			isDetached: false,
			headCommit: "abc1234",
			changedFiles: 1,
			additions: 1,
			deletions: 0,
		});

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("awaiting_review")}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).showActionRow).toBe(true);

		await act(async () => {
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
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).showActionRow).toBe(true);
	});

	it("hides the action row when the panel surface does not request it", async () => {
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("idle")}
					showActionRow={false}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).showActionRow).toBe(false);
	});

	it("keeps the activity line visible while assistant text is streaming", async () => {
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("running", {
						latestHookActivity: createHookActivity("assistant_delta"),
					})}
					incomingMessage={{
						id: "assistant-1",
						role: "assistant",
						content: "H",
						createdAt: 2,
					}}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		// Text streaming is not "thinking": the line says what the agent is actually doing.
		expect(requireSnapshot(latestSnapshot).agentActivityPhase).toBe("replying");
		expect(requireSnapshot(latestSnapshot).agentActivityLabel).toBe("Replying…");
	});

	it("keeps the activity line visible when assistant chunks arrive through incomingMessages only", async () => {
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("running")}
					incomingMessages={[
						{
							id: "assistant-1",
							role: "assistant",
							content: "H",
							createdAt: 2,
						},
					]}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).agentActivityLabel).not.toBeNull();

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("running")}
					incomingMessages={[
						{
							id: "assistant-1",
							role: "assistant",
							content: "Hello",
							createdAt: 2,
						},
					]}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).agentActivityLabel).not.toBeNull();
	});

	it("keeps the activity line visible after assistant activity begins", async () => {
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("running", {
						latestHookActivity: createHookActivity("assistant_delta"),
					})}
					incomingMessage={{
						id: "assistant-1",
						role: "assistant",
						content: "Let me edit this file",
						createdAt: 2,
					}}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).agentActivityLabel).not.toBeNull();
	});

	it("keeps the activity line visible when a new turn starts", async () => {
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("running", {
						latestHookActivity: createHookActivity("assistant_delta"),
					})}
					incomingMessage={{
						id: "assistant-1",
						role: "assistant",
						content: "Let me edit this file",
						createdAt: 2,
					}}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).agentActivityPhase).toBe("replying");

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("running", {
						latestHookActivity: {
							activityText: "Agent active",
							toolName: null,
							toolInputSummary: null,
							finalMessage: null,
							hookEventName: "turn_start",
							notificationType: null,
							source: "cline-sdk",
						},
					})}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		// The next turn's first request is a real "thinking" plateau again.
		expect(requireSnapshot(latestSnapshot).agentActivityPhase).toBe("thinking");
		expect(requireSnapshot(latestSnapshot).agentActivityLabel).toBe("Thinking…");
	});

	it("names the tool while a tool call row is visible", async () => {
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("running", {
						latestHookActivity: createHookActivity("assistant_delta"),
					})}
					incomingMessage={{
						id: "assistant-1",
						role: "assistant",
						content: "Let me edit this file",
						createdAt: 2,
					}}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).agentActivityPhase).toBe("replying");

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("running", {
						latestHookActivity: createHookActivity("tool_call"),
					})}
					incomingMessage={{
						id: "tool-1",
						role: "tool",
						content: "Tool: Edit",
						createdAt: 3,
						meta: {
							hookEventName: "tool_call_start",
							toolName: "Edit",
						},
					}}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).agentActivityPhase).toBe("tool");
	});

	it("restores a persisted draft when the panel mounts for its task scope", async () => {
		writeComposerDraft("ws-1:task-1", "survived the reconnect");
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={null}
					draftScope="ws-1:task-1"
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).draft).toBe("survived the reconnect");
	});

	it("clears the persisted draft once a send succeeds", async () => {
		writeComposerDraft("ws-1:task-1", "send me");
		const onSendMessage = vi.fn(async () => ({
			ok: true,
			chatMessage: { id: "sent-1", role: "user" as const, content: "send me", createdAt: 2 },
		}));
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={null}
					draftScope="ws-1:task-1"
					onSendMessage={onSendMessage}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).draft).toBe("send me");

		await act(async () => {
			await requireSnapshot(latestSnapshot).handleSendDraft();
		});

		expect(requireSnapshot(latestSnapshot).draft).toBe("");
		expect(readComposerDraft("ws-1:task-1")).toBe("");
	});

	it("offers the continue prompt for an interrupted turn once its transcript is loaded", async () => {
		let latestSnapshot: HookSnapshot | null = null;
		const transcript = [
			{ id: "assistant-1", role: "assistant" as const, content: "Stopped mid-edit.", createdAt: 2 },
		];

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("idle")}
					onSendMessage={async () => ({ ok: true })}
					incomingMessages={transcript}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).continuePrompt).toBe("Continue pls, your last turn was interrupted");
	});

	it("withholds the continue prompt for a finished turn or an empty transcript", async () => {
		let latestSnapshot: HookSnapshot | null = null;
		const transcript = [{ id: "assistant-1", role: "assistant" as const, content: "Done and ready.", createdAt: 2 }];
		const onSendMessage = async () => ({ ok: true });

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("awaiting_review")}
					onSendMessage={onSendMessage}
					incomingMessages={transcript}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).continuePrompt).toBeNull();

		// The same idle summary a fresh or `/clear`ed session reports, with nothing to continue.
		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("idle")}
					onSendMessage={onSendMessage}
					incomingMessages={[]}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).continuePrompt).toBeNull();
	});

	it("clears the draft before the send resolves and restores it when the send fails", async () => {
		let settleSend: (result: { ok: boolean; message?: string }) => void = () => {};
		const sendPromise = new Promise<{ ok: boolean; message?: string }>((resolve) => {
			settleSend = resolve;
		});
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("idle")}
					onSendMessage={() => sendPromise}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		await act(async () => {
			requireSnapshot(latestSnapshot).setDraft("Ship it");
			await Promise.resolve();
		});

		let sendTask: Promise<boolean> | undefined;
		await act(async () => {
			sendTask = requireSnapshot(latestSnapshot).handleSendDraft();
			await Promise.resolve();
		});

		// The composer is emptied at once and the turn already sits in the transcript: a cold thread
		// must not leave the same text in a box that looks frozen for seconds.
		expect(requireSnapshot(latestSnapshot).draft).toBe("");
		expect(requireSnapshot(latestSnapshot).messageIds).toHaveLength(1);
		expect(requireSnapshot(latestSnapshot).lastMessageContent).toBe("Ship it");

		await act(async () => {
			settleSend({ ok: false, message: "Boom" });
			await sendTask;
			await Promise.resolve();
		});

		// Nothing was dispatched, so the text comes back instead of being swallowed.
		expect(requireSnapshot(latestSnapshot).draft).toBe("Ship it");
		expect(requireSnapshot(latestSnapshot).messageIds).toEqual([]);
	});

	it("says the session is starting while a send is in flight", async () => {
		let settleSend: (result: { ok: boolean }) => void = () => {};
		const sendPromise = new Promise<{ ok: boolean }>((resolve) => {
			settleSend = resolve;
		});
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					summary={createSummary("idle")}
					onSendMessage={() => sendPromise}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).agentActivityPhase).toBeNull();

		await act(async () => {
			requireSnapshot(latestSnapshot).setDraft("Ship it");
			await Promise.resolve();
		});

		let sendTask: Promise<boolean> | undefined;
		await act(async () => {
			sendTask = requireSnapshot(latestSnapshot).handleSendDraft();
			await Promise.resolve();
		});

		// The summary is still `idle` until the runtime answers, so the start itself has to read as
		// progress — otherwise the pane is static for however long the worktree takes to rebuild.
		expect(requireSnapshot(latestSnapshot).agentActivityPhase).toBe("starting");
		expect(requireSnapshot(latestSnapshot).agentActivityLabel).toBe("Starting session…");

		await act(async () => {
			settleSend({ ok: true });
			await sendTask;
			await Promise.resolve();
		});

		expect(requireSnapshot(latestSnapshot).agentActivityPhase).toBeNull();
	});
});
