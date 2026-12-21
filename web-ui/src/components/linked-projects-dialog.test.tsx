import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LinkedProjectsDialog } from "@/components/linked-projects-dialog";
import type { UseLinkedProjectsResult } from "@/hooks/use-linked-projects";
import type { RuntimeLinkedProject, RuntimeProjectSummary } from "@/runtime/types";

const useLinkedProjectsMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-linked-projects", () => ({ useLinkedProjects: useLinkedProjectsMock }));

function project(id: string, name: string): RuntimeProjectSummary {
	return {
		id,
		name,
		path: `/projects/${name}`,
		taskCounts: { backlog: 0, in_progress: 0, review: 0, trash: 0 },
		runningTaskCount: 0,
	};
}

function link(projectId: string, label: string, missing = false): RuntimeLinkedProject {
	return { projectId, label, projectName: label, missing };
}

const DEFAULT_HANDOFF = { autoStart: true, maxTasksPerCall: 4 };

function state(overrides: Partial<UseLinkedProjectsResult> = {}): UseLinkedProjectsResult {
	return {
		linkedProjects: [],
		availableProjects: [project("ws-lib", "lib"), project("ws-mcp", "mcp")],
		handoffSettings: DEFAULT_HANDOFF,
		workspacePath: "/projects/app",
		isLoading: false,
		isSaving: false,
		save: vi.fn(async () => true),
		...overrides,
	};
}

describe("LinkedProjectsDialog", () => {
	let container: HTMLDivElement;
	let root: Root;
	let onOpenChange: ReturnType<typeof vi.fn<(open: boolean) => void>>;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		onOpenChange = vi.fn<(open: boolean) => void>();
		useLinkedProjectsMock.mockReset();
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
	});

	async function render(): Promise<void> {
		await act(async () => {
			root.render(<LinkedProjectsDialog open onOpenChange={onOpenChange} workspaceId="ws-app" />);
		});
	}

	function buttonByLabel(label: string): HTMLButtonElement | null {
		const found = Array.from(document.querySelectorAll("button")).find((button) => button.textContent === label);
		return (found as HTMLButtonElement | undefined) ?? null;
	}

	function checkboxFor(name: string): HTMLElement | null {
		const label = Array.from(document.querySelectorAll("label")).find((element) =>
			element.textContent?.includes(name),
		);
		return label?.querySelector("[role='checkbox']") ?? null;
	}

	function switchElement(): HTMLElement | null {
		return document.querySelector("[role='switch']");
	}

	function numberInput(): HTMLInputElement | null {
		return document.querySelector("#linked-projects-handoff-max");
	}

	// React tracks the previous value on the node, so a plain `input.value = …` is ignored.
	function setInputValue(input: HTMLInputElement, value: string): void {
		const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
		setter?.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
	}

	it("lists every registered project and pre-checks the linked ones", async () => {
		useLinkedProjectsMock.mockReturnValue(state({ linkedProjects: [link("ws-lib", "lib")] }));
		await render();

		expect(checkboxFor("lib")?.getAttribute("data-state")).toBe("checked");
		expect(checkboxFor("mcp")?.getAttribute("data-state")).toBe("unchecked");
		// Saving nothing has changed would be a no-op round trip.
		expect(buttonByLabel("Save")?.disabled).toBe(true);
	});

	it("saves the new selection when a project is checked", async () => {
		const save = vi.fn(async () => true);
		useLinkedProjectsMock.mockReturnValue(state({ linkedProjects: [link("ws-lib", "lib")], save }));
		await render();

		await act(async () => {
			checkboxFor("mcp")?.click();
		});
		await act(async () => {
			buttonByLabel("Save")?.click();
		});

		expect(save).toHaveBeenCalledWith(
			[{ projectId: "ws-lib", label: "lib" }, { projectId: "ws-mcp" }],
			DEFAULT_HANDOFF,
		);
		expect(onOpenChange).toHaveBeenCalledWith(false);
	});

	it("shows the handoff policy and saves it with the links", async () => {
		const save = vi.fn(async () => true);
		useLinkedProjectsMock.mockReturnValue(state({ save }));
		await render();

		expect(document.querySelector("[data-testid='linked-projects-handoff-settings']")).not.toBeNull();
		expect(switchElement()?.getAttribute("data-state")).toBe("checked");
		expect(numberInput()?.value).toBe("4");
		expect(buttonByLabel("Save")?.disabled).toBe(true);

		await act(async () => {
			switchElement()?.click();
		});
		await act(async () => {
			buttonByLabel("Save")?.click();
		});

		expect(save).toHaveBeenCalledWith([], { autoStart: false, maxTasksPerCall: 4 });
	});

	it("clamps the auto-start batch limit to 1-8", async () => {
		const save = vi.fn(async () => true);
		useLinkedProjectsMock.mockReturnValue(state({ save }));
		await render();

		await act(async () => {
			setInputValue(numberInput()!, "12");
		});
		await act(async () => {
			buttonByLabel("Save")?.click();
		});

		expect(save).toHaveBeenCalledWith([], { autoStart: true, maxTasksPerCall: 8 });
	});

	it("keeps the dialog open when the save fails", async () => {
		const save = vi.fn(async () => false);
		useLinkedProjectsMock.mockReturnValue(state({ save }));
		await render();

		await act(async () => {
			checkboxFor("lib")?.click();
		});
		await act(async () => {
			buttonByLabel("Save")?.click();
		});

		expect(save).toHaveBeenCalledTimes(1);
		expect(onOpenChange).not.toHaveBeenCalled();
	});

	it("reports a link whose project is gone and lets it be removed", async () => {
		const save = vi.fn(async () => true);
		useLinkedProjectsMock.mockReturnValue(state({ linkedProjects: [link("ws-gone", "gone", true)], save }));
		await render();

		expect(document.body.textContent).toContain("No longer registered");

		await act(async () => {
			buttonByLabel("Remove")?.click();
		});
		await act(async () => {
			buttonByLabel("Save")?.click();
		});

		expect(save).toHaveBeenCalledWith([], DEFAULT_HANDOFF);
	});

	it("does not re-seed its draft when equal links arrive as a new array", async () => {
		// The hook answers with `data ?? []`, so an unanswered (or refetched) query can hand over the
		// same links under a new identity. Seeding the draft on identity re-renders the dialog on
		// every render of the app, which starves the board hydration transition.
		let renderCount = 0;
		useLinkedProjectsMock.mockImplementation(() => {
			renderCount += 1;
			return state({ linkedProjects: [link("ws-lib", "lib")] });
		});
		await render();
		const settledRenderCount = renderCount;

		await act(async () => {
			root.render(<LinkedProjectsDialog open onOpenChange={onOpenChange} workspaceId="ws-app" />);
		});

		// A fresh-but-equal list costs at most the one render the parent asked for.
		expect(renderCount - settledRenderCount).toBeLessThanOrEqual(1);
		expect(checkboxFor("lib")?.getAttribute("data-state")).toBe("checked");
		expect(buttonByLabel("Save")?.disabled).toBe(true);
	});
});
