import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TopBar } from "@/components/top-bar";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { RuntimeTaskWorkspaceInfoResponse } from "@/runtime/types";

const { mockWorkspaceMetadata } = vi.hoisted(() => ({
	mockWorkspaceMetadata: { taskInfo: null as RuntimeTaskWorkspaceInfoResponse | null },
}));

vi.mock("@/stores/workspace-metadata-store", () => ({
	useHomeGitSummaryValue: () => null,
	useTaskWorkspaceInfoValue: () => mockWorkspaceMetadata.taskInfo,
	useTaskWorkspaceSnapshotValue: () => null,
}));

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement | null {
	return (Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === text) ??
		null) as HTMLButtonElement | null;
}

function setInputValue(input: HTMLInputElement, value: string): void {
	const descriptor = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value");
	descriptor?.set?.call(input, value);
	input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("TopBar script shortcut onboarding", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		mockWorkspaceMetadata.taskInfo = null;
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

	it("opens first-shortcut dialog from Run and saves when command is provided", async () => {
		const onCreateFirstShortcut = vi.fn(async () => ({ ok: true }));
		const onRunShortcut = vi.fn();

		await act(async () => {
			root.render(
				<TopBar
					openTargetOptions={[]}
					selectedOpenTargetId="vscode"
					onSelectOpenTarget={() => {}}
					onOpenWorkspace={() => {}}
					canOpenWorkspace={false}
					isOpeningWorkspace={false}
					shortcuts={[]}
					onRunShortcut={onRunShortcut}
					onCreateFirstShortcut={onCreateFirstShortcut}
				/>,
			);
		});

		const runButton = findButtonByText(container, "Run");
		expect(runButton).toBeInstanceOf(HTMLButtonElement);

		await act(async () => {
			runButton?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
			runButton?.click();
		});

		expect(document.body.textContent).toContain("Set up your first script shortcut");

		const commandInput = Array.from(document.body.querySelectorAll("input")).find(
			(input) => input.placeholder === "npm run dev",
		) as HTMLInputElement | undefined;
		expect(commandInput).toBeDefined();
		expect(commandInput?.value).toBe("");

		const saveButton = findButtonByText(document.body, "Save");
		expect(saveButton).toBeInstanceOf(HTMLButtonElement);
		expect(saveButton?.disabled).toBe(true);

		await act(async () => {
			if (!commandInput) {
				return;
			}
			setInputValue(commandInput, "pnpm dev");
		});
		expect(saveButton?.disabled).toBe(false);

		await act(async () => {
			saveButton?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
			saveButton?.click();
		});

		expect(onCreateFirstShortcut).toHaveBeenCalledWith({
			label: "Run",
			command: "pnpm dev",
			icon: "play",
		});
		expect(onRunShortcut).not.toHaveBeenCalled();
	});

	it("opens project memory from the header button", async () => {
		const onOpenProjectMemory = vi.fn();

		await act(async () => {
			root.render(
				<TooltipProvider>
					<TopBar
						openTargetOptions={[]}
						selectedOpenTargetId="vscode"
						onSelectOpenTarget={() => {}}
						onOpenWorkspace={() => {}}
						canOpenWorkspace={false}
						isOpeningWorkspace={false}
						onOpenProjectMemory={onOpenProjectMemory}
					/>
				</TooltipProvider>,
			);
		});

		const memoryButton = container.querySelector("[data-testid='open-project-memory-button']");
		expect(memoryButton).toBeInstanceOf(HTMLButtonElement);

		await act(async () => {
			memoryButton?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
			(memoryButton as HTMLButtonElement | null)?.click();
		});

		expect(onOpenProjectMemory).toHaveBeenCalledTimes(1);
	});

	it("opens linked projects from the header button", async () => {
		const onOpenProjectLinks = vi.fn();

		await act(async () => {
			root.render(
				<TooltipProvider>
					<TopBar
						openTargetOptions={[]}
						selectedOpenTargetId="vscode"
						onSelectOpenTarget={() => {}}
						onOpenWorkspace={() => {}}
						canOpenWorkspace={false}
						isOpeningWorkspace={false}
						onOpenProjectLinks={onOpenProjectLinks}
					/>
				</TooltipProvider>,
			);
		});

		const linksButton = container.querySelector("[data-testid='open-project-links-button']");
		expect(linksButton).toBeInstanceOf(HTMLButtonElement);
		expect(linksButton?.getAttribute("aria-label")).toBe("Linked projects");

		await act(async () => {
			linksButton?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
			(linksButton as HTMLButtonElement | null)?.click();
		});

		expect(onOpenProjectLinks).toHaveBeenCalledTimes(1);
	});

	it("hides the linked projects button while project actions are unavailable", async () => {
		await act(async () => {
			root.render(
				<TopBar
					openTargetOptions={[]}
					selectedOpenTargetId="vscode"
					onSelectOpenTarget={() => {}}
					onOpenWorkspace={() => {}}
					canOpenWorkspace={false}
					isOpeningWorkspace={false}
					onOpenProjectLinks={() => {}}
					hideProjectDependentActions
				/>,
			);
		});

		expect(container.querySelector("[data-testid='open-project-links-button']")).toBeNull();
	});

	it("hides the project memory button while project actions are unavailable", async () => {
		await act(async () => {
			root.render(
				<TopBar
					openTargetOptions={[]}
					selectedOpenTargetId="vscode"
					onSelectOpenTarget={() => {}}
					onOpenWorkspace={() => {}}
					canOpenWorkspace={false}
					isOpeningWorkspace={false}
					onOpenProjectMemory={() => {}}
					hideProjectDependentActions
				/>,
			);
		});

		expect(container.querySelector("[data-testid='open-project-memory-button']")).toBeNull();
		expect(container.querySelector("[data-testid='open-settings-button']")).toBeInstanceOf(HTMLButtonElement);
	});

	it("opens settings when the runtime hint is clicked", async () => {
		const onOpenSettings = vi.fn();

		await act(async () => {
			root.render(
				<TopBar
					openTargetOptions={[]}
					selectedOpenTargetId="vscode"
					onSelectOpenTarget={() => {}}
					onOpenWorkspace={() => {}}
					canOpenWorkspace={false}
					isOpeningWorkspace={false}
					runtimeHint="No agent configured"
					onOpenSettings={onOpenSettings}
				/>,
			);
		});

		const runtimeHintButton = findButtonByText(container, "No agent configured");
		expect(runtimeHintButton).toBeInstanceOf(HTMLButtonElement);

		await act(async () => {
			runtimeHintButton?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
			runtimeHintButton?.click();
		});

		expect(onOpenSettings).toHaveBeenCalledTimes(1);
	});

	it("offers the new-task dialog from the plus button just after the back arrow", async () => {
		const onCreateTask = vi.fn();
		const onBack = vi.fn();

		await act(async () => {
			root.render(
				<TopBar
					openTargetOptions={[]}
					selectedOpenTargetId="vscode"
					onSelectOpenTarget={() => {}}
					onOpenWorkspace={() => {}}
					canOpenWorkspace={false}
					isOpeningWorkspace={false}
					onCreateTask={onCreateTask}
					onBack={onBack}
				/>,
			);
		});

		const buttons = Array.from(container.querySelectorAll("button"));
		const plus = container.querySelector<HTMLButtonElement>('button[aria-label="Create task"]');
		const back = container.querySelector<HTMLButtonElement>('button[aria-label="Back to board"]');
		expect(plus).toBeInstanceOf(HTMLButtonElement);
		expect(back).toBeInstanceOf(HTMLButtonElement);
		// Back first, then new task: the way out sits at the edge, the plus next to it.
		expect(buttons.indexOf(back as HTMLButtonElement)).toBeLessThan(buttons.indexOf(plus as HTMLButtonElement));

		await act(async () => {
			plus?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
			plus?.click();
		});

		expect(onCreateTask).toHaveBeenCalledTimes(1);
	});

	it("hides the new-task plus button when no project is open", async () => {
		await act(async () => {
			root.render(
				<TopBar
					openTargetOptions={[]}
					selectedOpenTargetId="vscode"
					onSelectOpenTarget={() => {}}
					onOpenWorkspace={() => {}}
					canOpenWorkspace={false}
					isOpeningWorkspace={false}
				/>,
			);
		});

		expect(container.querySelector('button[aria-label="Create task"]')).toBeNull();
	});

	it("names the open task's worktree base ref next to its detached ref", async () => {
		mockWorkspaceMetadata.taskInfo = {
			taskId: "task-1",
			path: "/tmp/worktrees/task-1/kanban",
			exists: true,
			baseRef: "rkc-custom",
			branch: null,
			isDetached: true,
			headCommit: "1234567890abcdef",
		};

		await act(async () => {
			root.render(
				<TooltipProvider>
					<TopBar
						openTargetOptions={[]}
						selectedOpenTargetId="vscode"
						onSelectOpenTarget={() => {}}
						onOpenWorkspace={() => {}}
						canOpenWorkspace={false}
						isOpeningWorkspace={false}
						selectedTaskId="task-1"
						selectedTaskBaseRef="rkc-custom"
					/>
				</TooltipProvider>,
			);
		});

		// The branch button falls back to a commit hash because the worktree is detached, so the
		// base ref is the only branch name on screen.
		expect(container.textContent).toContain("12345678");
		expect(container.textContent).toContain("on");
		expect(container.textContent).toContain("rkc-custom");
	});
});
