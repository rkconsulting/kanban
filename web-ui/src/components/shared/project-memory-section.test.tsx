// The job buttons are the only place a memory pass is triggered by hand, so the
// section has to show which pass is running — otherwise a click looks inert for
// the whole round trip.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ProjectMemorySection } from "@/components/shared/project-memory-section";
import type { UseProjectMemoryResult } from "@/hooks/use-project-memory";
import type { RuntimeProjectMemoryJobState, RuntimeProjectMemoryResponse } from "@/runtime/types";

const useProjectMemoryMock = vi.hoisted(() => vi.fn());

vi.mock("@/hooks/use-project-memory", () => ({ useProjectMemory: useProjectMemoryMock }));

const MEMORY: RuntimeProjectMemoryResponse = {
	workspaceId: "workspace-1",
	path: "/repo/.kanban/memory.md",
	exists: true,
	content: "# Memory\n",
	size: { bytes: 9, approxTokens: 3, files: 1, updatedAt: 1 },
	settings: {
		enabled: true,
		consolidationEnabled: true,
		compactionEnabled: true,
		maxBytes: 16_384,
		creationPrompt: "creation",
		compactionPrompt: "compaction",
	},
	job: { running: false, lastError: null },
};

function memoryResult(overrides: Partial<UseProjectMemoryResult> = {}): UseProjectMemoryResult {
	const consolidate = vi.fn(async () => undefined);
	const compact = vi.fn(async () => undefined);
	return {
		memory: MEMORY,
		draftContent: "# Memory\n",
		draftSettings: MEMORY.settings,
		isLoading: false,
		isSaving: false,
		runningJob: null,
		error: null,
		setDraftContent: vi.fn(),
		setDraftSettings: vi.fn(),
		saveContent: vi.fn(async () => undefined),
		saveSettings: vi.fn(async () => undefined),
		consolidate,
		compact,
		refresh: vi.fn(),
		...overrides,
	};
}

function withJob(job: RuntimeProjectMemoryJobState): RuntimeProjectMemoryResponse {
	return { ...MEMORY, job };
}

describe("ProjectMemorySection job buttons", () => {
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
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
			previousActEnvironment;
		useProjectMemoryMock.mockReset();
	});

	const render = async (result: UseProjectMemoryResult): Promise<void> => {
		useProjectMemoryMock.mockReturnValue(result);
		await act(async () => {
			root.render(<ProjectMemorySection workspaceId="workspace-1" enabled />);
		});
	};

	const button = (label: string): HTMLButtonElement | undefined =>
		Array.from(container.querySelectorAll("button")).find((candidate) => candidate.textContent?.trim() === label);

	it("runs the pass the button names", async () => {
		const result = memoryResult();
		await render(result);

		await act(async () => {
			button("Consolidate now")?.click();
		});
		await act(async () => {
			button("Compact now")?.click();
		});

		expect(result.consolidate).toHaveBeenCalledTimes(1);
		expect(result.compact).toHaveBeenCalledTimes(1);
	});

	it("names the pass that is running and disables both buttons", async () => {
		await render(memoryResult({ runningJob: "consolidate" }));

		expect(button("Consolidating…")).toBeDefined();
		expect(button("Consolidate now")).toBeUndefined();
		expect(button("Compact now")?.disabled).toBe(true);
	});

	it("surfaces a background pass and its last failure", async () => {
		await render(memoryResult({ memory: withJob({ running: true, lastError: null }) }));
		expect(container.textContent).toContain("A memory pass is running in the background.");

		await render(memoryResult({ memory: withJob({ running: false, lastError: "no model configured" }) }));
		expect(container.textContent).toContain("Last memory pass failed: no model configured");
	});
});
