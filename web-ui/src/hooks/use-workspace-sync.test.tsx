import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useWorkspaceSync } from "@/hooks/use-workspace-sync";
import type { RuntimeTaskSessionSummary, RuntimeWorkspaceStateResponse } from "@/runtime/types";
import { resetProjectStateStore } from "@/stores/project-state-store";
import type { BoardData } from "@/types";

const fetchWorkspaceStateMock = vi.hoisted(() => vi.fn());

vi.mock("@/runtime/workspace-state-query", () => ({
	fetchWorkspaceState: fetchWorkspaceStateMock,
}));

function createBoard(taskId: string): BoardData {
	return {
		columns: [
			{
				id: "backlog",
				title: "Backlog",
				cards: [
					{
						id: taskId,
						title: `Prompt ${taskId}`,
						prompt: `Prompt ${taskId}`,
						startInPlanMode: false,
						autoReviewEnabled: false,
						autoReviewMode: "commit",
						baseRef: "main",
						createdAt: 1,
						updatedAt: 1,
					},
				],
			},
			{ id: "in_progress", title: "In Progress", cards: [] },
			{ id: "review", title: "Review", cards: [] },
			{ id: "trash", title: "Done", cards: [] },
		],
		dependencies: [],
	};
}

function createWorkspaceState(
	projectId: string,
	taskId: string,
	revision: number,
	sessions: Record<string, RuntimeTaskSessionSummary> = {},
): RuntimeWorkspaceStateResponse {
	return {
		repoPath: `/tmp/${projectId}`,
		statePath: `/tmp/${projectId}/.cline/kanban`,
		git: { currentBranch: "main", defaultBranch: "main", branches: ["main"] },
		board: createBoard(taskId),
		sessions,
		revision,
	};
}

function createSessionSummary(
	taskId: string,
	updatedAt: number,
	finalMessage: string | null,
): RuntimeTaskSessionSummary {
	return {
		taskId,
		state: finalMessage ? "awaiting_review" : "running",
		agentId: "cline",
		workspacePath: "/tmp/project-a",
		pid: null,
		startedAt: updatedAt - 100,
		updatedAt,
		lastOutputAt: updatedAt,
		reviewReason: finalMessage ? "hook" : null,
		exitCode: null,
		lastHookAt: updatedAt,
		latestHookActivity: finalMessage
			? {
					activityText: `Final: ${finalMessage}`,
					toolName: null,
					toolInputSummary: null,
					finalMessage,
					hookEventName: "agent_end",
					notificationType: null,
					source: "cline-sdk",
				}
			: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
	};
}

function createDeferred<T>() {
	let resolve!: (value: T) => void;
	const promise = new Promise<T>((nextResolve) => {
		resolve = nextResolve;
	});
	return { promise, resolve };
}

interface HookSnapshot {
	board: BoardData | null;
	sessions: Record<string, RuntimeTaskSessionSummary>;
	isProjectStatePending: boolean;
	refreshWorkspaceState: () => Promise<void>;
	resetWorkspaceSyncState: () => void;
}

interface HookHarnessProps {
	activeProjectId: string | null;
	currentProjectId: string | null;
	streamedWorkspaceState: RuntimeWorkspaceStateResponse | null;
	sessionsByWorkspaceId?: Record<string, Record<string, RuntimeTaskSessionSummary>>;
	hasReceivedSnapshot?: boolean;
	isDocumentVisible?: boolean;
	onSnapshot: (snapshot: HookSnapshot) => void;
}

function HookHarness({
	activeProjectId,
	currentProjectId,
	streamedWorkspaceState,
	sessionsByWorkspaceId = {},
	hasReceivedSnapshot = true,
	isDocumentVisible = false,
	onSnapshot,
}: HookHarnessProps): null {
	const { projectState, sessions, isProjectStatePending, refreshWorkspaceState, resetWorkspaceSyncState } =
		useWorkspaceSync({
			activeProjectId,
			currentProjectId,
			streamedWorkspaceState,
			sessionsByWorkspaceId,
			hasReceivedSnapshot,
			isDocumentVisible,
		});

	useEffect(() => {
		onSnapshot({
			board: projectState?.board ?? null,
			sessions,
			isProjectStatePending,
			refreshWorkspaceState,
			resetWorkspaceSyncState,
		});
	}, [isProjectStatePending, onSnapshot, projectState, refreshWorkspaceState, resetWorkspaceSyncState, sessions]);

	return null;
}

function requireSnapshot(snapshot: HookSnapshot | null): HookSnapshot {
	if (snapshot === null) {
		throw new Error("Expected a hook snapshot.");
	}
	return snapshot;
}

describe("useWorkspaceSync", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		fetchWorkspaceStateMock.mockReset();
		resetProjectStateStore();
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
		resetProjectStateStore();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	it("renders a project straight from the streamed snapshot", async () => {
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-a"
					streamedWorkspaceState={createWorkspaceState("project-a", "persisted-task", 1)}
					isDocumentVisible={true}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
		});

		const snapshot = requireSnapshot(latestSnapshot);
		expect(snapshot.board?.columns[0]?.cards[0]?.id).toBe("persisted-task");
		expect(snapshot.isProjectStatePending).toBe(false);
		// The snapshot is the state; a hydrated project is never asked for it again.
		expect(fetchWorkspaceStateMock).not.toHaveBeenCalled();
	});

	it("shows a cached project before its snapshot arrives again", async () => {
		let latestSnapshot: HookSnapshot | null = null;
		const onSnapshot = (snapshot: HookSnapshot) => {
			latestSnapshot = snapshot;
		};

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-a"
					streamedWorkspaceState={createWorkspaceState("project-a", "task-a", 1)}
					onSnapshot={onSnapshot}
				/>,
			);
		});
		const projectABoard = requireSnapshot(latestSnapshot).board;

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-b"
					currentProjectId="project-b"
					streamedWorkspaceState={createWorkspaceState("project-b", "task-b", 1)}
					onSnapshot={onSnapshot}
				/>,
			);
		});
		expect(requireSnapshot(latestSnapshot).board?.columns[0]?.cards[0]?.id).toBe("task-b");

		// Switching back: the stream is re-pointed, so its state is gone for a moment.
		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-b"
					streamedWorkspaceState={null}
					onSnapshot={onSnapshot}
				/>,
			);
		});

		const switchedBack = requireSnapshot(latestSnapshot);
		expect(switchedBack.board?.columns[0]?.cards[0]?.id).toBe("task-a");
		expect(switchedBack.board).toBe(projectABoard);
		expect(switchedBack.isProjectStatePending).toBe(false);
		expect(fetchWorkspaceStateMock).not.toHaveBeenCalled();
	});

	it("shows another project's live session frames when it is opened again", async () => {
		let latestSnapshot: HookSnapshot | null = null;
		const onSnapshot = (snapshot: HookSnapshot) => {
			latestSnapshot = snapshot;
		};

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-a"
					streamedWorkspaceState={createWorkspaceState("project-a", "task-a", 1)}
					onSnapshot={onSnapshot}
				/>,
			);
		});

		// The socket keeps delivering project A's turns while project B is on screen.
		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-b"
					currentProjectId="project-b"
					streamedWorkspaceState={createWorkspaceState("project-b", "task-b", 1)}
					sessionsByWorkspaceId={{ "project-a": { live: createSessionSummary("live", 70, "Turn done") } }}
					onSnapshot={onSnapshot}
				/>,
			);
		});
		expect(requireSnapshot(latestSnapshot).sessions.live).toBeUndefined();

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-b"
					streamedWorkspaceState={null}
					sessionsByWorkspaceId={{ "project-a": { live: createSessionSummary("live", 70, "Turn done") } }}
					onSnapshot={onSnapshot}
				/>,
			);
		});

		const returned = requireSnapshot(latestSnapshot);
		expect(returned.sessions.live?.latestHookActivity?.finalMessage).toBe("Turn done");
	});

	it("ignores a stale refresh response after the sync state is reset", async () => {
		const deferred = createDeferred<RuntimeWorkspaceStateResponse>();
		fetchWorkspaceStateMock.mockReturnValue(deferred.promise);

		let latestSnapshot: HookSnapshot | null = null;
		let refreshPromise: Promise<void> | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-a"
					streamedWorkspaceState={createWorkspaceState("project-a", "persisted-task", 1)}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
		});

		const initialSnapshot = requireSnapshot(latestSnapshot);
		expect(initialSnapshot.board?.columns[0]?.cards[0]?.id).toBe("persisted-task");

		await act(async () => {
			refreshPromise = initialSnapshot.refreshWorkspaceState();
		});
		await act(async () => {
			initialSnapshot.resetWorkspaceSyncState();
		});
		await act(async () => {
			deferred.resolve(createWorkspaceState("project-a", "stale-task", 1));
			await refreshPromise;
		});

		expect(requireSnapshot(latestSnapshot).board?.columns[0]?.cards[0]?.id).toBe("persisted-task");
	});

	it("preserves newer in-memory session summaries when refreshed state lacks them", async () => {
		const existingSummary = createSessionSummary("task-1", 1000, "All done");
		fetchWorkspaceStateMock.mockResolvedValue(createWorkspaceState("project-a", "persisted-task", 2));

		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-a"
					streamedWorkspaceState={createWorkspaceState("project-a", "persisted-task", 1, {
						"task-1": existingSummary,
					})}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
		});

		const initialSnapshot = requireSnapshot(latestSnapshot);
		expect(initialSnapshot.sessions["task-1"]?.latestHookActivity?.finalMessage).toBe("All done");

		await act(async () => {
			await initialSnapshot.refreshWorkspaceState();
		});

		expect(requireSnapshot(latestSnapshot).sessions["task-1"]?.latestHookActivity?.finalMessage).toBe("All done");
	});

	it("does not let an older streamed summary overwrite a newer one", async () => {
		const newerRunningSummary = createSessionSummary("task-1", 2000, null);
		const staleInterruptedSummary = createSessionSummary("task-1", 1000, "Stale output");
		let latestSnapshot: HookSnapshot | null = null;
		const onSnapshot = (snapshot: HookSnapshot) => {
			latestSnapshot = snapshot;
		};

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-a"
					streamedWorkspaceState={createWorkspaceState("project-a", "persisted-task", 1, {
						"task-1": newerRunningSummary,
					})}
					onSnapshot={onSnapshot}
				/>,
			);
		});
		expect(requireSnapshot(latestSnapshot).sessions["task-1"]?.updatedAt).toBe(2000);

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-a"
					streamedWorkspaceState={createWorkspaceState("project-a", "persisted-task", 2, {
						"task-1": staleInterruptedSummary,
					})}
					onSnapshot={onSnapshot}
				/>,
			);
		});

		const rerendered = requireSnapshot(latestSnapshot);
		expect(rerendered.sessions["task-1"]?.updatedAt).toBe(2000);
		expect(rerendered.sessions["task-1"]?.state).toBe("running");
	});

	it("queries the runtime for a project it has never hydrated", async () => {
		fetchWorkspaceStateMock.mockResolvedValue(createWorkspaceState("project-a", "fetched-task", 1));

		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-a"
					streamedWorkspaceState={null}
					isDocumentVisible={true}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
		});

		expect(fetchWorkspaceStateMock).toHaveBeenCalledTimes(1);
		expect(fetchWorkspaceStateMock).toHaveBeenCalledWith("project-a");
		expect(requireSnapshot(latestSnapshot).board?.columns[0]?.cards[0]?.id).toBe("fetched-task");
	});

	it("does not refresh workspace state before the initial runtime snapshot resolves", async () => {
		let latestSnapshot: HookSnapshot | null = null;

		await act(async () => {
			root.render(
				<HookHarness
					activeProjectId="project-a"
					currentProjectId="project-a"
					streamedWorkspaceState={null}
					hasReceivedSnapshot={false}
					isDocumentVisible={true}
					onSnapshot={(snapshot) => {
						latestSnapshot = snapshot;
					}}
				/>,
			);
		});

		expect(fetchWorkspaceStateMock).not.toHaveBeenCalled();
		expect(latestSnapshot).not.toBeNull();
	});
});
