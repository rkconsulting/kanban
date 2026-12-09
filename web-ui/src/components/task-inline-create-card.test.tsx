import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskInlineCreateCard } from "@/components/task-inline-create-card";

vi.mock("@/components/task-agent-model-picker", () => ({
	useTaskAgentModelPicker: () => ({
		agentOptions: [],
		clineProviderOptions: [],
		clineModelOptions: [],
		effectiveDefaultModelId: null,
		providerModels: [],
		isLoadingProviders: false,
		isLoadingModels: false,
		providerDefaultModels: {},
	}),
	TaskAgentModelPicker: () => null,
}));

type EditorProps = Partial<Parameters<typeof TaskInlineCreateCard>[0]> & { idPrefix: string };

function renderEditor(props: EditorProps): ReactElement {
	return (
		<TaskInlineCreateCard
			mode="edit"
			prompt="Do the thing"
			onPromptChange={() => {}}
			onCreate={() => {}}
			onCreateAndStart={() => {}}
			onCancel={() => {}}
			startInPlanMode={false}
			onStartInPlanModeChange={() => {}}
			autoReviewEnabled={false}
			onAutoReviewEnabledChange={() => {}}
			autoReviewMode="commit"
			onAutoReviewModeChange={() => {}}
			workspaceId="ws"
			branchRef="main"
			branchOptions={[{ value: "main", label: "main" }]}
			onBranchRefChange={() => {}}
			{...props}
		/>
	);
}

describe("TaskInlineCreateCard edit-mode outside-click", () => {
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
		vi.restoreAllMocks();
		container.remove();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	function findButton(text: string): HTMLButtonElement | undefined {
		return Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes(text));
	}

	it("does not save when clicking the save/start actions inside the card", async () => {
		const onCreate = vi.fn();

		await act(async () => {
			root.render(renderEditor({ idPrefix: "editor", onCreate }));
		});

		await act(async () => {
			findButton("Start")?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
		});

		expect(onCreate).not.toHaveBeenCalled();
	});

	it("does not save when clicking the worktree base ref trigger inside the card", async () => {
		const onCreate = vi.fn();

		await act(async () => {
			root.render(renderEditor({ idPrefix: "editor", onCreate }));
		});

		const branchButton = container.querySelector<HTMLButtonElement>("button[id$='branch-select']");
		expect(branchButton).not.toBeNull();

		await act(async () => {
			branchButton?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
		});

		expect(onCreate).not.toHaveBeenCalled();
	});

	it("does not save a co-mounted editor when clicking inside another editor", async () => {
		// Regression: the hidden home board and the detail sidebar can briefly mount
		// the same editor. Clicking inside the visible one must not be treated as an
		// outside click by the other instance.
		const onCreateA = vi.fn();
		const onCreateB = vi.fn();

		await act(async () => {
			root.render(
				<>
					{renderEditor({ idPrefix: "editor-a", onCreate: onCreateA })}
					{renderEditor({ idPrefix: "editor-b", onCreate: onCreateB })}
				</>,
			);
		});

		const editorA = container.querySelector<HTMLElement>("[data-kanban-inline-task-editor]");
		expect(editorA).not.toBeNull();

		await act(async () => {
			// Pointer-down on a save/start action inside editor A.
			const button = Array.from(editorA?.querySelectorAll("button") ?? []).find((candidate) =>
				candidate.textContent?.includes("Start"),
			);
			button?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
		});

		expect(onCreateA).not.toHaveBeenCalled();
		expect(onCreateB).not.toHaveBeenCalled();
	});

	it("does save when clicking outside every editor", async () => {
		const onCreate = vi.fn();

		await act(async () => {
			root.render(renderEditor({ idPrefix: "editor", onCreate }));
		});

		await act(async () => {
			document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
		});

		expect(onCreate).toHaveBeenCalledTimes(1);
	});

	it("renders a permanent-delete action in edit mode and calls onDelete without saving", async () => {
		const onDelete = vi.fn();
		const onCreate = vi.fn();

		await act(async () => {
			root.render(renderEditor({ idPrefix: "editor", onDelete, onCreate }));
		});

		const deleteButton = container.querySelector<HTMLButtonElement>("button[aria-label='Delete task permanently']");
		expect(deleteButton).not.toBeNull();

		await act(async () => {
			// Clicking delete is inside the editor, so it must not trigger the outside-click save.
			deleteButton?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
			deleteButton?.click();
		});

		expect(onDelete).toHaveBeenCalledTimes(1);
		expect(onCreate).not.toHaveBeenCalled();
	});

	it("does not render a delete action when onDelete is not provided", async () => {
		await act(async () => {
			root.render(renderEditor({ idPrefix: "editor" }));
		});

		expect(container.querySelector("button[aria-label='Delete task permanently']")).toBeNull();
	});

	it("keeps the compact prompt box the narrow backlog column needs", async () => {
		await act(async () => {
			root.render(renderEditor({ idPrefix: "editor" }));
		});

		const textarea = container.querySelector<HTMLTextAreaElement>("textarea");
		expect(textarea?.style.minHeight).toBe("80px");
		expect(textarea?.style.maxHeight).toBe("200px");
	});
});
