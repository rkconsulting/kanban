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

function jobResponse(
	commit?: RuntimeProjectMemoryCommit,
	push?: RuntimeProjectMemoryJobResponse["push"],
): RuntimeProjectMemoryJobResponse {
	const base: RuntimeProjectMemoryJobResponse = commit
		? { ok: true, processed: 1, commit }
		: { ok: true, processed: 1 };
	return push ? { ...base, push } : base;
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

	// A pass that did no work still reports success, so the button used to look
	// dead: the click finished, nothing changed, nothing was said.
	it("explains a pass that had nothing to do", async () => {
		consolidateProjectMemoryMock.mockResolvedValue({
			ok: true,
			processed: 0,
			skipped: "no_archived_history",
		});

		await run();

		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "primary",
			message: "No new archived activity since the last pass — nothing to consolidate yet.",
		});
	});

	it("falls back to a generic explanation when the runtime gave no reason", async () => {
		consolidateProjectMemoryMock.mockResolvedValue({ ok: true, processed: 0 });

		await run();

		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "primary",
			message: "The pass finished without changing anything.",
		});
	});

	it("says how many tasks a consolidation folded in", async () => {
		consolidateProjectMemoryMock.mockResolvedValue({
			ok: true,
			processed: 3,
			commit: { committed: true, commit: "abc1234", skipReason: null, error: null },
		});

		await run();

		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "success",
			message: "Consolidated 3 tasks of archived activity into project memory.",
		});
	});

	it("explains a compaction that is already within its size limit", async () => {
		compactProjectMemoryMock.mockResolvedValue({ ok: true, processed: 0, skipped: "within_size_limit" });

		await act(async () => {
			await snapshot?.compact();
		});

		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "primary",
			message: "Memory is already within its size limit — nothing to compact.",
		});
	});

	it("reports a failed pass instead of a commit", async () => {
		consolidateProjectMemoryMock.mockResolvedValue({ ok: false, processed: 0, error: "no model configured" });

		await run();

		expect(snapshot?.error).toBe("no model configured");
		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "danger",
			message: "Project memory consolidation failed: no model configured",
		});
	});

	it("says which pass is running while it is in flight", async () => {
		let release: (() => void) | null = null;
		consolidateProjectMemoryMock.mockImplementation(
			async () =>
				await new Promise<RuntimeProjectMemoryJobResponse>((resolve) => {
					release = () => resolve(jobResponse());
				}),
		);

		await act(async () => {
			void snapshot?.consolidate();
		});

		expect(snapshot?.runningJob).toBe("consolidate");

		await act(async () => {
			release?.();
		});

		expect(snapshot?.runningJob).toBeNull();
	});

	// Kanban pushes its own memory commit so it never becomes a divergence in front of the next
	// fast-forward. A refusal that will not clear itself says why; a race it retries into is quiet.
	it("warns when its own memory commit could not be pushed", async () => {
		consolidateProjectMemoryMock.mockResolvedValue(
			jobResponse(undefined, {
				pushed: false,
				settled: false,
				squashed: false,
				baseRef: "main",
				commit: null,
				error: null,
				skipped: "user_changes_in_checkout",
			}),
		);

		await run();

		expect(showAppToastMock).toHaveBeenCalledWith({
			intent: "warning",
			message:
				"Project memory updated, but Kanban could not push its memory commit: the checkout has uncommitted changes of your own.",
		});
	});

	it("stays quiet about a memory push another operation is in the way of", async () => {
		consolidateProjectMemoryMock.mockResolvedValue(
			jobResponse(
				{ committed: true, commit: "abc1234", skipReason: null, error: null },
				{
					pushed: false,
					settled: false,
					squashed: false,
					baseRef: "main",
					commit: null,
					error: null,
					skipped: "lock_busy",
				},
			),
		);

		await run();

		const messages = showAppToastMock.mock.calls.map((call) => (call[0] as { message: string }).message);
		expect(messages.some((message) => message.includes("could not push"))).toBe(false);
		expect(messages).toContain("Project memory updated and committed.");
	});
});
