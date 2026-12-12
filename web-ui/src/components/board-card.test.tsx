import type { ReactNode } from "react";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BoardCard, PREPARING_WORKTREE_LABEL } from "@/components/board-card";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TASK_GIT_ACTION_LABELS } from "@/git-actions/task-git-action-labels";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import type { ReviewTaskWorkspaceSnapshot } from "@/types";

let mockWorkspaceSnapshot: ReviewTaskWorkspaceSnapshot | undefined;
let mockMeasureWidths = [240, 240, 240];
let mockMeasureCallCount = 0;

vi.mock("@hello-pangea/dnd", () => ({
	Draggable: ({
		children,
	}: {
		children: (
			provided: {
				innerRef: (element: HTMLDivElement | null) => void;
				draggableProps: object;
				dragHandleProps: object;
			},
			snapshot: { isDragging: boolean },
		) => ReactNode;
	}): React.ReactElement => (
		<>{children({ innerRef: () => {}, draggableProps: {}, dragHandleProps: {} }, { isDragging: false })}</>
	),
}));

vi.mock("@/stores/workspace-metadata-store", () => ({
	useTaskWorkspaceSnapshotValue: () => mockWorkspaceSnapshot,
}));

vi.mock("@/utils/react-use", () => ({
	useMedia: () => false,
	useMeasure: () => {
		mockMeasureCallCount += 1;
		const width = mockMeasureWidths[(mockMeasureCallCount - 1) % mockMeasureWidths.length] ?? 240;
		return [
			() => {},
			{
				width,
				height: 0,
				top: 0,
				left: 0,
				bottom: 0,
				right: 0,
				x: 0,
				y: 0,
				toJSON: () => ({}),
			},
		];
	},
}));

vi.mock("@/utils/text-measure", () => ({
	DEFAULT_TEXT_MEASURE_FONT: "400 14px sans-serif",
	measureTextWidth: (value: string) => value.length * 8,
	readElementFontShorthand: () => "400 14px sans-serif",
}));

vi.mock("@/utils/task-prompt", async () => {
	const actual = await vi.importActual<typeof import("@/utils/task-prompt")>("@/utils/task-prompt");
	return {
		...actual,
		truncateTaskPromptLabel: (prompt: string) => prompt.split("||")[0]?.trim() ?? "",
		normalizePromptForDisplay: (value: string) => value.split("||")[0]?.trim() ?? value.trim(),
		getTaskPromptDescription: (prompt: string, title: string) => {
			const normalized = prompt.trim();
			if (!normalized.startsWith(title)) {
				return normalized;
			}
			return normalized.slice(title.length).replace(/^\|\|/, "").trim();
		},
	};
});

function createCard(overrides?: Partial<Parameters<typeof BoardCard>[0]["card"]>) {
	return {
		id: "task-1",
		title: "Review API changes",
		prompt: "Review API changes",
		startInPlanMode: false,
		autoReviewEnabled: false,
		autoReviewMode: "commit" as const,
		baseRef: "main",
		createdAt: 1,
		updatedAt: 1,
		...overrides,
	};
}

function createSummary(
	state: RuntimeTaskSessionSummary["state"],
	overrides?: Partial<RuntimeTaskSessionSummary>,
): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state,
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: 1,
		lastOutputAt: 1,
		reviewReason: null,
		exitCode: null,
		lastHookAt: 1,
		latestHookActivity: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
		...overrides,
	};
}

function Harness(): React.ReactElement {
	const [card, setCard] = useState(
		createCard({
			autoReviewEnabled: true,
			autoReviewMode: "pr",
		}),
	);

	return (
		<BoardCard
			card={card}
			index={0}
			columnId="backlog"
			onCancelAutomaticAction={() => {
				setCard((currentCard) => ({
					...currentCard,
					autoReviewEnabled: false,
				}));
			}}
		/>
	);
}

describe("BoardCard", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		mockWorkspaceSnapshot = undefined;
		mockMeasureWidths = [240, 240, 240];
		mockMeasureCallCount = 0;
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(() => ({
			x: 0,
			y: 0,
			left: 0,
			top: 0,
			width: 240,
			height: 32,
			right: 240,
			bottom: 32,
			toJSON: () => ({}),
		}));
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		vi.restoreAllMocks();
		container.remove();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	it("shows a mode-specific cancel button and hides it after canceling auto review", async () => {
		await act(async () => {
			root.render(<Harness />);
		});

		const cancelButton = Array.from(container.querySelectorAll("button")).find(
			(button) => button.textContent?.trim() === "Cancel Auto-PR",
		);
		expect(cancelButton).toBeDefined();

		await act(async () => {
			cancelButton?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
			cancelButton?.click();
		});

		const nextCancelButton = Array.from(container.querySelectorAll("button")).find((button) =>
			button.textContent?.includes("Cancel Auto-"),
		);
		expect(nextCancelButton).toBeUndefined();
	});

	it("shows a loading state on the review done button while moving to done", async () => {
		await act(async () => {
			root.render(<BoardCard card={createCard()} index={0} columnId="review" isMoveToTrashLoading />);
		});

		const trashButton = container.querySelector('button[aria-label="Move task to done"]');
		expect(trashButton).toBeInstanceOf(HTMLButtonElement);
		expect((trashButton as HTMLButtonElement | null)?.disabled).toBe(true);
		expect(trashButton?.querySelector("svg.animate-spin")).toBeTruthy();
	});

	it("says the worktree is being prepared while a restored card waits on its checkout", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="review"
					sessionSummary={createSummary("interrupted")}
					isPreparingWorktree
				/>,
			);
		});

		// A card restored from Done keeps its stale `interrupted` summary, so the pending flag is the
		// only thing that can show the wait — it has to spin in Review, where `running` never arrives.
		expect(container.querySelector("svg.animate-spin")).toBeTruthy();
		expect(container.textContent).toContain(PREPARING_WORKTREE_LABEL);
		const trashButton = container.querySelector('button[aria-label="Move task to done"]');
		expect((trashButton as HTMLButtonElement | null)?.disabled).toBe(true);
	});

	it("disables the review git actions while the worktree is being prepared", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="review"
					sessionSummary={createSummary("interrupted", { reportedGitStatus: "uncommitted" })}
					isPreparingWorktree
					onCommit={() => {}}
					onOpenPr={() => {}}
				/>,
			);
		});

		const findGitAction = (label: string) =>
			Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === label);
		const commitButton = findGitAction(TASK_GIT_ACTION_LABELS.commit);
		const prButton = findGitAction(TASK_GIT_ACTION_LABELS.pr);
		expect(commitButton).toBeInstanceOf(HTMLButtonElement);
		expect(prButton).toBeInstanceOf(HTMLButtonElement);
		// Committing against a half-built checkout is the one thing a restore cannot recover from.
		expect((commitButton as HTMLButtonElement | undefined)?.disabled).toBe(true);
		expect((prButton as HTMLButtonElement | undefined)?.disabled).toBe(true);
	});

	it("spins only while an agent is actually running, not for every in-progress card", async () => {
		await act(async () => {
			root.render(
				<TooltipProvider>
					<BoardCard
						card={createCard()}
						index={0}
						columnId="in_progress"
						sessionSummary={createSummary("running")}
					/>
				</TooltipProvider>,
			);
		});
		expect(container.querySelector("svg.animate-spin")).toBeTruthy();

		// A restart keeps the card in this column with nothing running, so the spinner (which
		// means "an agent is working") must not run forever.
		await act(async () => {
			root.render(
				<TooltipProvider>
					<BoardCard card={createCard()} index={0} columnId="in_progress" sessionSummary={createSummary("idle")} />
				</TooltipProvider>,
			);
		});
		expect(container.querySelector("svg.animate-spin")).toBeNull();
		expect(container.querySelector("svg.lucide-circle-pause")).toBeTruthy();
	});

	it("shows inline see more and less controls for long descriptions", async () => {
		const description =
			"Alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigma tau final hidden segment";

		await act(async () => {
			root.render(
				<BoardCard card={createCard({ prompt: `Task title||${description}` })} index={0} columnId="backlog" />,
			);
		});

		const findButton = (label: string) =>
			Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === label);

		const seeMoreButton = findButton("See more");
		expect(seeMoreButton).toBeDefined();
		expect(container.textContent).not.toContain("final hidden segment");

		await act(async () => {
			seeMoreButton?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
			seeMoreButton?.click();
		});

		expect(findButton("See more")).toBeUndefined();
		expect(findButton("Less")).toBeDefined();
		expect(container.textContent).toContain(description);

		const lessButton = findButton("Less");
		await act(async () => {
			lessButton?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
			lessButton?.click();
		});

		expect(findButton("See more")).toBeDefined();
		expect(container.textContent).not.toContain("final hidden segment");
	});

	it("reconstructs and shows trashed worktree path when workspace metadata is not tracked", async () => {
		await act(async () => {
			root.render(
				<TooltipProvider>
					<BoardCard
						card={createCard({ id: "trash-task-1" })}
						index={0}
						columnId="trash"
						workspacePath="/Users/alice/projects/kanban"
					/>
				</TooltipProvider>,
			);
		});

		expect(container.textContent).toContain("~/.cline/worktrees/trash-task-1/kanban");
	});

	it("shows the worktree base ref next to the worktree ref it does not replace", async () => {
		mockWorkspaceSnapshot = {
			taskId: "task-1",
			path: "/tmp/worktrees/task-1",
			branch: null,
			isDetached: true,
			headCommit: "1234567890abcdef",
			changedFiles: 2,
			additions: 5,
			deletions: 1,
		};

		await act(async () => {
			root.render(
				<TooltipProvider>
					<BoardCard card={createCard({ baseRef: "rkc-custom" })} index={0} columnId="in_progress" />
				</TooltipProvider>,
			);
		});

		// A detached task worktree has no branch name, so the picked base ref and the short head
		// hash are two different facts and both stay on the line.
		expect(container.textContent).toContain("rkc-custom");
		expect(container.textContent).toContain("12345678");
		expect(container.textContent).toContain("2 files");
	});

	it("shows the base ref on a backlog card that has no worktree yet", async () => {
		await act(async () => {
			root.render(
				<TooltipProvider>
					<BoardCard card={createCard({ baseRef: "release/2.0" })} index={0} columnId="backlog" />
				</TooltipProvider>,
			);
		});

		expect(container.textContent).toContain("release/2.0");
	});

	it("keeps the done card title readable instead of striking it through", async () => {
		await act(async () => {
			root.render(
				<TooltipProvider>
					<BoardCard card={createCard({ title: "Ship the release" })} index={0} columnId="trash" />
				</TooltipProvider>,
			);
		});

		const title = container.querySelector("p.kb-line-clamp-1");
		expect(title?.textContent).toBe("Ship the release");
		// Done cards stay muted, but the title itself must not read as deleted text.
		expect(title?.className).not.toContain("line-through");
		expect(title?.className).toContain("text-text-tertiary");
	});

	it("shows formatted agent override details with model name and reasoning effort", async () => {
		mockWorkspaceSnapshot = {
			taskId: "task-1",
			path: "/tmp/worktrees/task-1",
			branch: "feature/override",
			isDetached: false,
			headCommit: "1234567890abcdef",
			changedFiles: 2,
			additions: 5,
			deletions: 1,
		};

		await act(async () => {
			root.render(
				<BoardCard
					card={createCard({
						agentId: "cline",
						clineSettings: {
							modelId: "openai/gpt-5.5",
							reasoningEffort: "low",
						},
					})}
					index={0}
					columnId="review"
				/>,
			);
		});

		expect(container.textContent).toContain("Cline");
		expect(container.textContent).toContain("GPT-5.5 (Low)");
		expect(container.textContent).not.toContain("openai/gpt-5.5");
	});

	it("shows the task-level indicator for reasoning-only overrides", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard({
						clineSettings: {
							reasoningEffort: "low",
						},
					})}
					index={0}
					columnId="backlog"
					defaultClineModelId="openai/gpt-5.5"
				/>,
			);
		});

		expect(container.textContent).toContain("GPT-5.5 (Low)");
	});

	it("shows a fallback indicator for reasoning-only overrides without a resolved default model", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard({
						clineSettings: {
							reasoningEffort: "low",
						},
					})}
					index={0}
					columnId="backlog"
				/>,
			);
		});

		expect(container.textContent).toContain("Default model (Low)");
	});

	it("shows explicit default reasoning metadata for reasoning-only task overrides", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard({
						agentId: "cline",
						clineSettings: {},
					})}
					index={0}
					columnId="backlog"
					defaultClineModelId="openai/gpt-5.5"
				/>,
			);
		});

		expect(container.textContent).toContain("GPT-5.5 (Default)");
		expect(container.textContent).not.toContain("GPT-5.5 (High)");
	});

	it("does not mislabel provider-only overrides as the global default model", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard({
						clineSettings: {
							providerId: "groq",
						},
					})}
					index={0}
					columnId="backlog"
					defaultClineModelId="openai/gpt-5.5"
				/>,
			);
		});

		expect(container.textContent).toContain("Provider: groq");
		expect(container.textContent).not.toContain("GPT-5.5");
	});

	it("does not show inherited global reasoning for explicit model overrides using default effort", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard({
						agentId: "cline",
						clineSettings: {
							modelId: "openai/gpt-5.5",
						},
					})}
					index={0}
					columnId="backlog"
				/>,
			);
		});

		expect(container.textContent).toContain("GPT-5.5");
		expect(container.textContent).not.toContain("GPT-5.5 (High)");
	});

	it("shows tool input details in the session preview text", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="in_progress"
					sessionSummary={{
						taskId: "task-1",
						state: "running",
						agentId: "cline",
						workspacePath: "/tmp/worktree",
						pid: null,
						startedAt: Date.now(),
						updatedAt: Date.now(),
						lastOutputAt: Date.now(),
						reviewReason: null,
						exitCode: null,
						lastHookAt: Date.now(),
						latestHookActivity: {
							activityText: "Using Read",
							toolName: "Read",
							toolInputSummary: "src/index.ts",
							finalMessage: null,
							hookEventName: "tool_call",
							notificationType: null,
							source: "cline-sdk",
						},
						latestTurnCheckpoint: null,
						previousTurnCheckpoint: null,
					}}
				/>,
			);
		});

		expect(container.textContent).toContain("Read(src/index.ts)");
		expect(container.textContent).not.toContain("Using Read");
	});

	it("shows non-cline tool activity in the compact tool label format", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="in_progress"
					sessionSummary={createSummary("running", {
						agentId: "claude",
						latestHookActivity: {
							activityText: "Completed Read: src/index.ts",
							toolName: "Read",
							toolInputSummary: null,
							finalMessage: null,
							hookEventName: "tool_result",
							notificationType: null,
							source: "claude",
						},
					})}
				/>,
			);
		});

		expect(container.textContent).toContain("Read(src/index.ts)");
		expect(container.textContent).not.toContain("Completed Read");
	});

	it("keeps canonical tool names in the session preview label", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="in_progress"
					sessionSummary={createSummary("running", {
						agentId: "kiro",
						latestHookActivity: {
							activityText: "Using fs_write: src/index.ts",
							toolName: "fs_write",
							toolInputSummary: null,
							finalMessage: null,
							hookEventName: "preToolUse",
							notificationType: null,
							source: "kiro",
						},
					})}
				/>,
			);
		});

		expect(container.textContent).toContain("fs_write(src/index.ts)");
	});

	it("parses codex tool activity into the compact tool label format", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="in_progress"
					sessionSummary={createSummary("running", {
						agentId: "codex",
						latestHookActivity: {
							activityText: "Calling Read: src/index.ts",
							toolName: null,
							toolInputSummary: null,
							finalMessage: null,
							hookEventName: "raw_response_item",
							notificationType: null,
							source: "codex",
						},
					})}
				/>,
			);
		});

		expect(container.textContent).toContain("Read(src/index.ts)");
		expect(container.textContent).not.toContain("Calling Read");
	});

	it("does not show a stale bare tool name for non-tool review updates", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="review"
					sessionSummary={createSummary("awaiting_review", {
						agentId: "kiro",
						latestHookActivity: {
							activityText: "Waiting for review",
							toolName: "fs_write",
							toolInputSummary: null,
							finalMessage: null,
							hookEventName: "stop",
							notificationType: null,
							source: "kiro",
						},
					})}
				/>,
			);
		});

		expect(container.textContent).toContain("Waiting for review");
		expect(container.textContent).not.toContain("fs_write");
	});

	it("keeps showing the last cline tool label during assistant streaming", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="in_progress"
					sessionSummary={{
						taskId: "task-1",
						state: "running",
						agentId: "cline",
						workspacePath: "/tmp/worktree",
						pid: null,
						startedAt: Date.now(),
						updatedAt: Date.now(),
						lastOutputAt: Date.now(),
						reviewReason: null,
						exitCode: null,
						lastHookAt: Date.now(),
						latestHookActivity: {
							activityText: "Agent active",
							toolName: "Read",
							toolInputSummary: "src/index.ts",
							finalMessage: "Looking at the file now",
							hookEventName: "assistant_delta",
							notificationType: null,
							source: "cline-sdk",
						},
						latestTurnCheckpoint: null,
						previousTurnCheckpoint: null,
					}}
				/>,
			);
		});

		expect(container.textContent).toContain("Read(src/index.ts)");
		expect(container.textContent).not.toContain("Thinking...");
	});

	it("renders a new card description before the async measure observer reports width", async () => {
		mockMeasureWidths = [0, 0, 0];

		await act(async () => {
			root.render(
				<BoardCard
					card={createCard({ prompt: "Task title||Freshly created task description" })}
					index={0}
					columnId="backlog"
				/>,
			);
		});

		expect(container.textContent).toContain("Freshly created task description");
	});

	it("renders session activity as single-line truncated text on trash cards", async () => {
		const preview =
			"Reviewing the archived implementation details and collecting the final notes for the handoff before cleanup hidden tail";

		await act(async () => {
			root.render(
				<TooltipProvider>
					<BoardCard
						card={createCard()}
						index={0}
						columnId="trash"
						sessionSummary={createSummary("awaiting_review", {
							latestHookActivity: {
								activityText: null,
								toolName: null,
								toolInputSummary: null,
								finalMessage: preview,
								hookEventName: "assistant_delta",
								notificationType: null,
								source: "cline-sdk",
							},
						})}
					/>
				</TooltipProvider>,
			);
		});

		const findButton = (label: string) =>
			Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === label);

		// Session activity uses CSS truncation with no See more / Less buttons
		expect(findButton("See more")).toBeUndefined();
		expect(findButton("Less")).toBeUndefined();

		// The full text is in the DOM (CSS handles visual truncation)
		expect(container.textContent).toContain(preview);
	});

	it("renders session activity as single-line truncated text for running tasks", async () => {
		const preview =
			"Reviewing the archived implementation details and collecting the final notes for the handoff before cleanup hidden tail";

		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="in_progress"
					sessionSummary={createSummary("running", {
						latestHookActivity: {
							activityText: null,
							toolName: null,
							toolInputSummary: null,
							finalMessage: preview,
							hookEventName: "assistant_delta",
							notificationType: null,
							source: "cline-sdk",
						},
					})}
				/>,
			);
		});

		const findButton = (label: string) =>
			Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === label);

		// Session activity uses CSS truncation with no See more / Less buttons
		expect(findButton("See more")).toBeUndefined();
		expect(findButton("Less")).toBeUndefined();

		// The full text is in the DOM (CSS handles visual truncation)
		expect(container.textContent).toContain(preview);
	});

	it("shows the latest assistant preview on active task cards", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="in_progress"
					sessionSummary={createSummary("running", {
						latestHookActivity: {
							activityText: "Reviewing the final diff",
							toolName: null,
							toolInputSummary: null,
							finalMessage: "Reviewing the final diff",
							hookEventName: "assistant_delta",
							notificationType: null,
							source: "cline-sdk",
						},
					})}
				/>,
			);
		});

		expect(container.textContent).toContain("Reviewing the final diff");
		expect(container.textContent).not.toContain("Thinking...");
	});

	it("shows normal agent messages without the agent prefix", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="in_progress"
					sessionSummary={createSummary("running", {
						agentId: "codex",
						latestHookActivity: {
							activityText: "Agent: checking the next file",
							toolName: null,
							toolInputSummary: null,
							finalMessage: null,
							hookEventName: "agent_message",
							notificationType: null,
							source: "codex",
						},
					})}
				/>,
			);
		});

		expect(container.textContent).toContain("checking the next file");
		expect(container.textContent).not.toContain("Agent:");
	});

	it("pins the task cost to the bottom-right corner and keeps the git buttons clear of it", async () => {
		mockWorkspaceSnapshot = {
			taskId: "task-1",
			path: "/tmp/worktrees/task-1",
			branch: "feature/cost",
			isDetached: false,
			headCommit: "1234567890abcdef",
			changedFiles: 2,
			additions: 5,
			deletions: 1,
		};

		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="review"
					sessionSummary={createSummary("awaiting_review", {
						usage: {
							inputTokens: 42_000,
							outputTokens: 3_500,
							cacheReadTokens: 0,
							cacheWriteTokens: 0,
							totalCostUsd: 0.42,
						},
						autoContinueCount: 1,
						autoContinueCostUsd: 0.0021,
					})}
				/>,
			);
		});

		const costPill = container.querySelector<HTMLElement>('[title^="Task total:"]');
		expect(costPill?.textContent).toBe("$0.42");
		expect(costPill?.getAttribute("title")).toContain("Task total: $0.4221");
		// The card quotes the same task total the chat composer shows, never just this session.
		expect(costPill?.getAttribute("title")).toContain("This session: $0.4200");
		// The pills are pinned as one corner group so a git chip can sit next to the cost.
		expect(costPill?.parentElement?.className).toContain("absolute");
		expect(costPill?.parentElement?.className).toContain("bottom-1.5");
		expect(costPill?.parentElement?.className).toContain("right-1.5");

		// The pills hover over the card body, so the row that would sit under them reserves room.
		// Two chips share this corner (the badge and the cost), so the reservation is a slot wider.
		const openPrButton = Array.from(container.querySelectorAll("button")).find(
			(button) => button.textContent?.trim() === "Open PR",
		);
		expect(openPrButton?.parentElement?.className).toContain("pr-24");

		// The auto-continue badge is a corner chip now, not a metadata row, and it is the short form
		// so it shares the width with the cost pill.
		const autoContinueBadge = container.querySelector<HTMLElement>('[title^="Kanban nudged"]');
		expect(autoContinueBadge?.textContent).toBe("×1");
		expect(autoContinueBadge?.parentElement?.className).toContain("absolute");
		expect(autoContinueBadge?.parentElement?.className).toContain("bottom-1.5");
		expect(autoContinueBadge?.parentElement?.className).toContain("right-1.5");
		expect(autoContinueBadge?.className).toContain("bg-surface-1");
		expect(container.textContent).not.toContain("Auto-continue ×1");
	});

	it("shows Commit + Push and Open PR only while the agent reports uncommitted work", async () => {
		mockWorkspaceSnapshot = {
			taskId: "task-1",
			path: "/tmp/worktrees/task-1",
			branch: "feature/git",
			isDetached: false,
			headCommit: "1234567890abcdef",
			changedFiles: 3,
			additions: 5,
			deletions: 1,
		};

		const renderCard = async (reportedGitStatus: RuntimeTaskSessionSummary["reportedGitStatus"]) => {
			await act(async () => {
				root.render(
					<BoardCard
						card={createCard()}
						index={0}
						columnId="review"
						sessionSummary={createSummary("awaiting_review", { reportedGitStatus })}
					/>,
				);
			});
		};
		const findGitAction = (label: string) =>
			Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === label);

		await renderCard("uncommitted");
		expect(findGitAction("Commit + Push")).toBeTruthy();
		expect(findGitAction("Open PR")).toBeTruthy();

		// A pushed card retires the prompts even while the worktree still shows changes.
		await renderCard("committed");
		expect(findGitAction("Commit + Push")).toBeUndefined();
		expect(findGitAction("Open PR")).toBeUndefined();

		await renderCard("pushed");
		expect(findGitAction("Commit + Push")).toBeUndefined();

		// No report at all (PTY agents, older sessions) keeps the worktree-based buttons.
		await renderCard(null);
		expect(findGitAction("Commit + Push")).toBeTruthy();
	});

	it("tints Open PR with the accent outline while Commit + Push stays solid", async () => {
		mockWorkspaceSnapshot = {
			taskId: "task-1",
			path: "/tmp/worktrees/task-1",
			branch: "feature/git",
			isDetached: false,
			headCommit: "1234567890abcdef",
			changedFiles: 3,
			additions: 5,
			deletions: 1,
		};

		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="review"
					sessionSummary={createSummary("awaiting_review", { reportedGitStatus: "uncommitted" })}
				/>,
			);
		});

		const classesOf = (label: string) =>
			(
				Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === label)
					?.className ?? ""
			).split(/\s+/);

		// The card mirrors the action row: Open PR is an accent tint with an accent outline.
		const openPrClasses = classesOf(TASK_GIT_ACTION_LABELS.pr);
		expect(openPrClasses).toContain("text-accent");
		expect(openPrClasses).toContain("bg-accent/10");

		// Commit + Push stays the one solid call to action.
		const commitClasses = classesOf(TASK_GIT_ACTION_LABELS.commit);
		expect(commitClasses).toContain("bg-accent");
		expect(commitClasses).not.toContain("bg-accent/10");
	});

	it("shows the committed / pushed state as a git chip in the card corner", async () => {
		const renderCard = async (reportedGitStatus: RuntimeTaskSessionSummary["reportedGitStatus"]) => {
			await act(async () => {
				root.render(
					<BoardCard
						card={createCard()}
						index={0}
						columnId="review"
						sessionSummary={createSummary("awaiting_review", {
							reportedGitStatus,
							usage: {
								inputTokens: 1_000,
								outputTokens: 200,
								cacheReadTokens: 0,
								cacheWriteTokens: 0,
								totalCostUsd: 0.42,
							},
						})}
					/>,
				);
			});
		};
		const findChip = () => container.querySelector<HTMLElement>('[title^="The agent reports the work"]');

		await renderCard("committed");
		// Just the checks: no label, no border, and no vertical nudge to fake an alignment.
		expect(findChip()?.textContent).toBe("");
		expect(findChip()?.querySelectorAll("svg")).toHaveLength(1);
		expect(findChip()?.className).toContain("bg-transparent");
		expect(findChip()?.className).toContain("border-0");
		expect(findChip()?.className).toContain("border-0");
		expect(findChip()?.className).toContain("text-status-green/60");
		expect(findChip()?.className).not.toContain("top-[2px]");
		// The checks share one gap-free group, so `✓✓` reads as a single mark.
		const checkGroup = findChip()?.querySelector("svg")?.parentElement;
		expect(checkGroup?.className).toContain("inline-flex");
		expect(checkGroup?.className).not.toContain("gap");
		// Pinned in the corner group, left of the cost pill, sharing one bottom baseline.
		expect(findChip()?.parentElement?.className).toContain("absolute");
		expect(findChip()?.parentElement?.className).toContain("bottom-1.5");
		expect(findChip()?.parentElement?.className).toContain("items-end");
		expect(container.querySelector('[title^="Task total:"]')).not.toBeNull();

		await renderCard("pushed");
		expect(findChip()?.querySelectorAll("svg")).toHaveLength(2);

		// Uncommitted is carried by the buttons and the accent, so the corner stays clean.
		await renderCard("uncommitted");
		expect(findChip()).toBeNull();
	});

	it("orders the corner as nudge badge, git mark, cost — badge nearest the checks", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="review"
					sessionSummary={createSummary("awaiting_review", {
						reportedGitStatus: "pushed",
						autoContinueCount: 2,
						usage: {
							inputTokens: 1_000,
							outputTokens: 200,
							cacheReadTokens: 0,
							cacheWriteTokens: 0,
							totalCostUsd: 0.42,
						},
					})}
				/>,
			);
		});

		const gitChip = container.querySelector<HTMLElement>('[title^="The agent reports the work"]');
		const corner = gitChip?.parentElement;
		const badge = container.querySelector<HTMLElement>('[title^="Kanban nudged"]');
		const cost = container.querySelector<HTMLElement>('[title^="Task total:"]');

		expect(badge?.parentElement).toBe(corner);
		expect(cost?.parentElement).toBe(corner);
		// Three chips share the corner, so the button rows reserve the widest slot.
		expect(corner?.children).toHaveLength(3);
		expect(badge?.nextElementSibling).toBe(gitChip);
		expect(gitChip?.nextElementSibling).toBe(cost);
		// The count reads alone in the corner; the full wording stays in the tooltip.
		expect(badge?.textContent).toBe("×2");
		expect(badge?.getAttribute("title")).toContain("Kanban nudged this task 2×");
	});

	it("opens the corner for a nudge badge even when there is no cost or git chip", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="review"
					sessionSummary={createSummary("awaiting_review", { autoContinueCount: 1 })}
				/>,
			);
		});

		const badge = container.querySelector<HTMLElement>('[title^="Kanban nudged"]');
		expect(badge?.parentElement?.className).toContain("absolute");
		expect(badge?.parentElement?.children).toHaveLength(1);
	});

	it("accents the card border with the git state", async () => {
		const renderCard = async (reportedGitStatus: RuntimeTaskSessionSummary["reportedGitStatus"]) => {
			await act(async () => {
				root.render(
					<BoardCard
						card={createCard()}
						index={0}
						columnId="review"
						sessionSummary={createSummary("awaiting_review", { reportedGitStatus })}
					/>,
				);
			});
		};
		const cardBorderClass = () => container.querySelector<HTMLElement>(".kb-board-card-shell > div")?.className;

		await renderCard("uncommitted");
		expect(cardBorderClass()).toContain("border-status-blue/50");

		await renderCard("committed");
		expect(cardBorderClass()).toContain("border-status-green/40");

		await renderCard("pushed");
		expect(cardBorderClass()).toContain("border-status-green/40");

		await renderCard(null);
		expect(cardBorderClass()).toContain("border-border-bright");
	});

	it("renders no cost pill when the provider reports no cost", async () => {
		await act(async () => {
			root.render(
				<BoardCard
					card={createCard()}
					index={0}
					columnId="in_progress"
					sessionSummary={createSummary("running", {
						usage: {
							inputTokens: 1_000,
							outputTokens: 200,
							cacheReadTokens: 0,
							cacheWriteTokens: 0,
							totalCostUsd: null,
						},
					})}
				/>,
			);
		});

		expect(container.querySelector('[title^="Agent:"]')).toBeNull();
	});
});
