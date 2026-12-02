// A memory pass that could not commit leaves the memory unversioned, so the
// editor has to say what happened to the commit instead of staying silent.
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type UseProjectMemoryResult, useProjectMemory } from "@/hooks/use-project-memory";
import type {
	RuntimeProjectMemoryCommit,
	RuntimeProjectMemoryJobResponse,
	RuntimeProjectMemoryResponse,
} from "@/runtime/types";

const fetchProjectMemoryMock = vi.hoisted(() => vi.fn());
const consolidateProjectMemoryMock = vi.hoisted(() => vi.fn());
const compactProjectMemoryMock = vi.hoisted(() => vi.fn());
const showAppToastMock = vi.hoisted(() => vi.fn());

vi.mock("@/runtime/project-memory-query", () => ({
	fetchProjectMemory: fetchProjectMemoryMock,
	consolidateProjectMemory: consolidateProjectMemoryMock,
	compactProjectMemory: compactProjectMemoryMock,
	saveProjectMemory: vi.fn(),
	saveProjectMemorySettings: vi.fn(),
}));

vi.mock("@/components/app-toaster", () => ({ showAppToast: showAppToastMock }));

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

function jobResponse(commit?: RuntimeProjectMemoryCommit): RuntimeProjectMemoryJobResponse {
	return commit ? { ok: true, processed: 1, commit } : { ok: true, processed: 1 };
}

function Harness({ onSnapshot }: { onSnapshot: (snapshot: UseProjectMemoryResult) => void }): null {
	const snapshot = useProjectMemory("workspace-1", true);

	useEffect(() => {
		onSnapshot(snapshot);
	}, [onSnapshot, snapshot]);

	return null;
}

describe("useProjectMemory commit feedback", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;
	let snapshot: UseProjectMemoryResult | null;

	beforeEach(async () => {
		fetchProjectMemoryMock.mockReset();
		consolidateProjectMemoryMock.mockReset();
		compactProjectMemoryMock.mockReset();
		showAppToastMock.mockReset();
		fetchProjectMemoryMock.mockResolvedValue(MEMORY);
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		snapshot = null;
		const onSnapshot = (next: UseProjectMemoryResult): void => {
			snapshot = next;
		};
		await act(async () => {
			root.render(<Harness onSnapshot={onSnapshot} />);
		});
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
			previousActEnvironment;
	});

	const run = async (): Promise<void> => {
		await act(async () => {
			await snapshot?.consolidate();
		});
	};

	it("confirms a committed memory pass", async () => {
		consolidateProjectMemoryMock.mockResolvedValue(
			jobResponse({ committed: true, commit: "abc1234", skipReason: null, error: null }),
		);

		await run();

		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "success",
			message: "Project memory updated and committed.",
		});
	});

	it("warns when the commit failed", async () => {
		consolidateProjectMemoryMock.mockResolvedValue(
			jobResponse({ committed: false, commit: null, skipReason: null, error: "index.lock exists" }),
		);

		await run();

		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "warning",
			message: "Project memory updated, but committing it failed: index.lock exists",
		});
	});

	it("warns when the commit waited for an in-progress git operation", async () => {
		consolidateProjectMemoryMock.mockResolvedValue(
			jobResponse({ committed: false, commit: null, skipReason: "git_operation_in_progress", error: null }),
		);

		await run();

		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "warning",
			message: "Project memory updated. Left uncommitted while a git operation is in progress.",
		});
	});

	it("stays quiet when the pass did not touch the memory file", async () => {
		consolidateProjectMemoryMock.mockResolvedValue(jobResponse());

		await run();

		expect(showAppToastMock).not.toHaveBeenCalled();
	});

	it("reports a failed pass instead of a commit", async () => {
		consolidateProjectMemoryMock.mockResolvedValue({ ok: false, processed: 0, error: "no model configured" });

		await run();

		expect(showAppToastMock).not.toHaveBeenCalled();
		expect(snapshot?.error).toBe("no model configured");
	});
});
