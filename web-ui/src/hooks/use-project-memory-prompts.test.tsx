import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type UseProjectMemoryPromptsResult, useProjectMemoryPrompts } from "@/hooks/use-project-memory-prompts";
import type { RuntimeProjectMemoryPrompts } from "@/runtime/types";

const fetchProjectMemoryPromptsMock = vi.hoisted(() => vi.fn());
const saveProjectMemoryPromptsMock = vi.hoisted(() => vi.fn());

vi.mock("@/runtime/project-memory-query", () => ({
	fetchProjectMemoryPrompts: fetchProjectMemoryPromptsMock,
	saveProjectMemoryPrompts: saveProjectMemoryPromptsMock,
}));

const STORED_PROMPTS: RuntimeProjectMemoryPrompts = {
	creationPrompt: "stored creation",
	compactionPrompt: "stored compaction",
	mergePrompt: "merge",
	globalCreationPrompt: "global creation",
	globalCompactionPrompt: "global compaction",
	globalCreationPromptDefault: "global creation default",
	globalCompactionPromptDefault: "global compaction default",
	archiveDigestPrompt: "stored digest",
	archiveDigestPromptDefault: "default digest",
	creationPromptDefault: "default creation",
	compactionPromptDefault: "default compaction",
	mergePromptDefault: "default merge",
};

type HookSnapshot = UseProjectMemoryPromptsResult;

function HookHarness({
	workspaceId,
	onSnapshot,
}: {
	workspaceId: string | null;
	onSnapshot: (snapshot: HookSnapshot) => void;
}): null {
	const snapshot = useProjectMemoryPrompts(workspaceId, true);

	useEffect(() => {
		onSnapshot(snapshot);
	}, [onSnapshot, snapshot]);

	return null;
}

describe("useProjectMemoryPrompts", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		fetchProjectMemoryPromptsMock.mockReset();
		saveProjectMemoryPromptsMock.mockReset();
		fetchProjectMemoryPromptsMock.mockResolvedValue(STORED_PROMPTS);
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

	async function renderHarness(): Promise<{
		snapshots: HookSnapshot[];
		latest: () => HookSnapshot | undefined;
	}> {
		let snapshots: HookSnapshot[] = [];
		await act(async () => {
			root.render(
				<HookHarness
					workspaceId="project-a"
					onSnapshot={(snapshot) => {
						snapshots = [...snapshots, snapshot];
					}}
				/>,
			);
			await Promise.resolve();
			await Promise.resolve();
		});
		return { snapshots, latest: () => snapshots[snapshots.length - 1] };
	}

	it("seeds drafts from the stored prompts and exposes the built-in defaults", async () => {
		const { latest } = await renderHarness();
		const snapshot = latest();

		expect(fetchProjectMemoryPromptsMock).toHaveBeenCalledWith("project-a");
		expect(snapshot?.drafts.creationPrompt).toBe("stored creation");
		expect(snapshot?.drafts.compactionPrompt).toBe("stored compaction");
		expect(snapshot?.defaults).toEqual({
			mergePrompt: "default merge",
			archiveDigestPrompt: "default digest",
			creationPrompt: "default creation",
			globalCreationPrompt: "global creation default",
			globalCompactionPrompt: "global compaction default",
			compactionPrompt: "default compaction",
		});
		expect(snapshot?.hasUnsavedChanges).toBe(false);
	});

	it("tracks draft changes and resets a single prompt to its default", async () => {
		const { latest } = await renderHarness();

		await act(async () => {
			latest()?.setDraftPrompt("creationPrompt", "edited creation");
		});
		expect(latest()?.drafts.creationPrompt).toBe("edited creation");
		expect(latest()?.drafts.compactionPrompt).toBe("stored compaction");
		expect(latest()?.hasUnsavedChanges).toBe(true);

		await act(async () => {
			latest()?.resetPromptToDefault("creationPrompt");
		});
		expect(latest()?.drafts.creationPrompt).toBe("default creation");
	});

	it("persists both prompts and clears the dirty flag", async () => {
		saveProjectMemoryPromptsMock.mockResolvedValue({ ...STORED_PROMPTS, creationPrompt: "edited creation" });
		const { latest } = await renderHarness();

		await act(async () => {
			latest()?.setDraftPrompt("creationPrompt", "edited creation");
		});

		let saved = false;
		await act(async () => {
			saved = (await latest()?.save()) ?? false;
		});

		expect(saved).toBe(true);
		expect(saveProjectMemoryPromptsMock).toHaveBeenCalledWith("project-a", {
			creationPrompt: "edited creation",
			compactionPrompt: "stored compaction",
			mergePrompt: "merge",
			globalCreationPrompt: "global creation",
			globalCompactionPrompt: "global compaction",
			archiveDigestPrompt: "stored digest",
		});
		expect(latest()?.prompts?.creationPrompt).toBe("edited creation");
		expect(latest()?.hasUnsavedChanges).toBe(false);
	});

	it("reports save failures without dropping the draft", async () => {
		saveProjectMemoryPromptsMock.mockRejectedValue(new Error("runtime offline"));
		const { latest } = await renderHarness();

		await act(async () => {
			latest()?.setDraftPrompt("compactionPrompt", "edited compaction");
		});

		let saved = true;
		await act(async () => {
			saved = (await latest()?.save()) ?? true;
		});

		expect(saved).toBe(false);
		expect(latest()?.error).toBe("runtime offline");
		expect(latest()?.drafts.compactionPrompt).toBe("edited compaction");
	});
});
