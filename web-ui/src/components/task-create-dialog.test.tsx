import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TaskCreateDialog } from "@/components/task-create-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";

vi.mock("react-hotkeys-hook", () => ({
	useHotkeys: () => {},
}));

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

type DialogProps = Partial<Parameters<typeof TaskCreateDialog>[0]>;

const PROMPT_DRAFT = "Refactor the worktree swap so a rebuild never races a session start.";

function renderDialog(overrides: DialogProps = {}): ReactElement {
	return (
		<TaskCreateDialog
			open
			onOpenChange={() => {}}
			prompt=""
			onPromptChange={() => {}}
			images={[]}
			onImagesChange={() => {}}
			onCreate={() => null}
			onCreateAndStart={() => null}
			onCreateMultiple={() => []}
			onCreateAndStartMultiple={() => []}
			onCreateStartAndOpen={() => null}
			startInPlanMode={false}
			onStartInPlanModeChange={() => {}}
			autoReviewEnabled={false}
			onAutoReviewEnabledChange={() => {}}
			autoReviewMode="commit"
			onAutoReviewModeChange={() => {}}
			workspaceId="ws-1"
			branchRef="main"
			branchOptions={[{ value: "main", label: "main" }]}
			onBranchRefChange={() => {}}
			{...overrides}
		/>
	);
}

function queryTaskDialog(): HTMLElement | null {
	return document.querySelector<HTMLElement>('[role="dialog"]');
}

function queryDiscardDialog(): HTMLElement | null {
	return document.querySelector<HTMLElement>('[role="alertdialog"]');
}

function findButton(text: string): HTMLButtonElement | undefined {
	return Array.from(document.querySelectorAll("button")).find((button) => button.textContent?.includes(text));
}

/** The header `X` is the only icon-only button in the task dialog with no aria-label. */
function findHeaderCloseButton(): HTMLButtonElement | undefined {
	const dialog = queryTaskDialog();
	if (!dialog) {
		return undefined;
	}
	return Array.from(dialog.querySelectorAll("button")).find(
		(button) => !button.textContent?.trim() && !button.getAttribute("aria-label"),
	);
}

describe("TaskCreateDialog draft guard", () => {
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

	it("closes straight away when nothing has been typed", async () => {
		const onOpenChange = vi.fn();
		await act(async () => {
			root.render(renderDialog({ onOpenChange }));
		});

		await act(async () => {
			findHeaderCloseButton()?.click();
		});

		expect(onOpenChange).toHaveBeenCalledWith(false);
		expect(queryDiscardDialog()).toBeNull();
	});

	it("asks before discarding a typed prompt instead of closing", async () => {
		const onOpenChange = vi.fn();
		await act(async () => {
			root.render(renderDialog({ prompt: PROMPT_DRAFT, onOpenChange }));
		});

		await act(async () => {
			findHeaderCloseButton()?.click();
		});

		expect(onOpenChange).not.toHaveBeenCalled();
		expect(queryDiscardDialog()).not.toBeNull();
		expect(queryTaskDialog()).not.toBeNull();
		expect(document.body.textContent).toContain("Discard this task draft?");
	});

	it("asks instead of closing on Escape", async () => {
		const onOpenChange = vi.fn();
		await act(async () => {
			root.render(renderDialog({ prompt: PROMPT_DRAFT, onOpenChange }));
		});

		await act(async () => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});

		expect(onOpenChange).not.toHaveBeenCalled();
		expect(queryDiscardDialog()).not.toBeNull();
	});

	it("asks instead of closing on an overlay click", async () => {
		const onOpenChange = vi.fn();
		await act(async () => {
			root.render(renderDialog({ prompt: PROMPT_DRAFT, onOpenChange }));
		});

		await act(async () => {
			document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
		});

		expect(onOpenChange).not.toHaveBeenCalled();
		expect(queryDiscardDialog()).not.toBeNull();
	});

	it("treats attached images as draft content", async () => {
		const onOpenChange = vi.fn();
		await act(async () => {
			root.render(
				<TooltipProvider>
					{renderDialog({
						images: [{ id: "img-1", data: "AAAA", mimeType: "image/png", name: "shot.png" }],
						onOpenChange,
					})}
				</TooltipProvider>,
			);
		});

		await act(async () => {
			findHeaderCloseButton()?.click();
		});

		expect(onOpenChange).not.toHaveBeenCalled();
		expect(queryDiscardDialog()).not.toBeNull();
	});

	it("keeps the dialog open when the confirmation is dismissed", async () => {
		const onOpenChange = vi.fn();
		await act(async () => {
			root.render(renderDialog({ prompt: PROMPT_DRAFT, onOpenChange }));
		});

		await act(async () => {
			findHeaderCloseButton()?.click();
		});
		await act(async () => {
			findButton("Keep editing")?.click();
		});

		expect(onOpenChange).not.toHaveBeenCalled();
		expect(queryDiscardDialog()).toBeNull();
		expect(queryTaskDialog()?.querySelector("textarea")?.value).toBe(PROMPT_DRAFT);
	});

	it("requires an explicit choice on the confirmation, where Escape keeps editing", async () => {
		const onOpenChange = vi.fn();
		await act(async () => {
			root.render(renderDialog({ prompt: PROMPT_DRAFT, onOpenChange }));
		});

		await act(async () => {
			findHeaderCloseButton()?.click();
		});
		expect(queryDiscardDialog()).not.toBeNull();

		// AlertDialog ignores backdrop clicks, so nothing can be discarded by accident.
		await act(async () => {
			document.body.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
		});
		expect(onOpenChange).not.toHaveBeenCalled();
		expect(queryDiscardDialog()).not.toBeNull();

		// Escape on the confirmation means "keep editing", and must not reach the task dialog.
		await act(async () => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(onOpenChange).not.toHaveBeenCalled();
		expect(queryDiscardDialog()).toBeNull();
		expect(queryTaskDialog()).not.toBeNull();
	});

	it("closes once the discard is confirmed", async () => {
		const onOpenChange = vi.fn();
		await act(async () => {
			root.render(renderDialog({ prompt: PROMPT_DRAFT, onOpenChange }));
		});

		await act(async () => {
			findHeaderCloseButton()?.click();
		});
		await act(async () => {
			findButton("Discard draft")?.click();
		});

		expect(onOpenChange).toHaveBeenCalledTimes(1);
		expect(onOpenChange).toHaveBeenCalledWith(false);
		expect(queryDiscardDialog()).toBeNull();
	});

	it("gives the wider dialog three extra lines of prompt typing room", async () => {
		await act(async () => {
			root.render(renderDialog());
		});

		const textarea = queryTaskDialog()?.querySelector<HTMLTextAreaElement>("textarea");
		expect(textarea?.style.minHeight).toBe("152px");
		expect(textarea?.style.maxHeight).toBe("290px");
	});

	it("only guards the edit dialog once its prompt actually changed", async () => {
		const onOpenChange = vi.fn();
		await act(async () => {
			root.render(renderDialog({ variant: "edit", open: false, prompt: PROMPT_DRAFT, onOpenChange }));
		});
		await act(async () => {
			root.render(renderDialog({ variant: "edit", open: true, prompt: PROMPT_DRAFT, onOpenChange }));
		});

		await act(async () => {
			findHeaderCloseButton()?.click();
		});

		expect(onOpenChange).toHaveBeenCalledWith(false);
		expect(queryDiscardDialog()).toBeNull();

		onOpenChange.mockClear();
		const editedPrompt = `${PROMPT_DRAFT} Also add a regression test.`;
		await act(async () => {
			root.render(renderDialog({ variant: "edit", open: true, prompt: editedPrompt, onOpenChange }));
		});

		await act(async () => {
			findHeaderCloseButton()?.click();
		});

		expect(onOpenChange).not.toHaveBeenCalled();
		expect(queryDiscardDialog()).not.toBeNull();
	});
});
