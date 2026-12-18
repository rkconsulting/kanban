import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { LinkedProjectsDialog } from "@/components/linked-projects-dialog";
import type { UseLinkedProjectsResult } from "@/hooks/use-linked-projects";
import type { RuntimeLinkedProject, RuntimeProjectSummary } from "@/runtime/types";

const useLinkedProjectsMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-linked-projects", () => ({ useLinkedProjects: useLinkedProjectsMock }));

function project(id: string, name: string): RuntimeProjectSummary {
	return { id, name, path: `/projects/${name}`, taskCounts: { backlog: 0, in_progress: 0, review: 0, trash: 0 } };
}

function link(projectId: string, label: string, missing = false): RuntimeLinkedProject {
	return { projectId, label, projectName: label, missing };
}

function state(overrides: Partial<UseLinkedProjectsResult> = {}): UseLinkedProjectsResult {
	return {
		linkedProjects: [],
		availableProjects: [project("ws-lib", "lib"), project("ws-mcp", "mcp")],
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

		expect(save).toHaveBeenCalledWith([{ projectId: "ws-lib", label: "lib" }, { projectId: "ws-mcp" }]);
		expect(onOpenChange).toHaveBeenCalledWith(false);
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

		expect(save).toHaveBeenCalledWith([]);
	});
});
