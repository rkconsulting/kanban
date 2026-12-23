import { afterEach, describe, expect, it } from "vitest";

import type { RuntimeTaskSessionSummary, RuntimeWorkspaceStateResponse } from "@/runtime/types";
import { LocalStorageKey, removeLocalStorageItem } from "@/storage/local-storage-store";
import {
	activateProjectState,
	applyProjectWorkspaceState,
	deleteProjectState,
	getProjectState,
	hasHydratedProjectState,
	readProjectStateCacheLimit,
	resetProjectStateStore,
	setProjectStateCacheLimit,
	updateProjectBoard,
	updateProjectSessions,
} from "@/stores/project-state-store";
import type { BoardData } from "@/types";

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
	revision: number,
	taskId = `${projectId}-task`,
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

function createSessionSummary(taskId: string, updatedAt: number): RuntimeTaskSessionSummary {
	return {
		taskId,
		state: "running",
		agentId: "cline",
		workspacePath: "/tmp/project-a",
		pid: null,
		startedAt: updatedAt - 100,
		updatedAt,
		lastOutputAt: updatedAt,
		reviewReason: null,
		exitCode: null,
		lastHookAt: updatedAt,
		latestHookActivity: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
	};
}

function firstCardId(projectId: string): string | undefined {
	return getProjectState(projectId)?.board.columns[0]?.cards[0]?.id;
}

afterEach(() => {
	resetProjectStateStore();
	removeLocalStorageItem(LocalStorageKey.ProjectStateCacheLimit);
});

describe("project-state-store", () => {
	it("keeps two projects' boards and sessions apart", () => {
		applyProjectWorkspaceState(
			"project-a",
			createWorkspaceState("project-a", 1, "task-a", { "task-a": createSessionSummary("task-a", 10) }),
		);
		applyProjectWorkspaceState(
			"project-b",
			createWorkspaceState("project-b", 1, "task-b", { "task-b": createSessionSummary("task-b", 20) }),
		);

		expect(firstCardId("project-a")).toBe("task-a");
		expect(firstCardId("project-b")).toBe("task-b");
		expect(Object.keys(getProjectState("project-a")?.sessions ?? {})).toEqual(["task-a"]);
		expect(Object.keys(getProjectState("project-b")?.sessions ?? {})).toEqual(["task-b"]);
	});

	it("satisfies a repeat snapshot without re-hydrating the board", () => {
		applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 3));
		const hydratedBoard = getProjectState("project-a")?.board;

		const outcome = applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 3));

		expect(outcome).toBe("unchanged");
		expect(getProjectState("project-a")?.board).toBe(hydratedBoard);
	});

	it("re-hydrates the board when the revision moves", () => {
		applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 3, "old-task"));
		const staleBoard = getProjectState("project-a")?.board;

		const outcome = applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 4, "new-task"));

		expect(outcome).toBe("hydrated");
		expect(getProjectState("project-a")?.board).not.toBe(staleBoard);
		expect(firstCardId("project-a")).toBe("new-task");
	});

	it("merges sessions from a same-revision snapshot without touching the board", () => {
		applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 2));
		const board = getProjectState("project-a")?.board;

		const outcome = applyProjectWorkspaceState(
			"project-a",
			createWorkspaceState("project-a", 2, "project-a-task", { live: createSessionSummary("live", 50) }),
		);

		expect(outcome).toBe("reconciled");
		expect(getProjectState("project-a")?.board).toBe(board);
		expect(getProjectState("project-a")?.sessions.live?.updatedAt).toBe(50);
	});

	it("ignores a snapshot older than the entry's revision", () => {
		applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 5, "current-task"));

		const outcome = applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 4, "late-task"));

		expect(outcome).toBe("stale");
		expect(firstCardId("project-a")).toBe("current-task");
		expect(getProjectState("project-a")?.revision).toBe(5);
	});

	it("writes a local board edit into that project's entry only", () => {
		applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 1, "task-a"));
		applyProjectWorkspaceState("project-b", createWorkspaceState("project-b", 1, "task-b"));
		const projectBBoard = getProjectState("project-b")?.board;

		updateProjectBoard("project-a", (currentBoard) => ({ ...currentBoard, dependencies: [] }));

		expect(getProjectState("project-a")?.board).not.toBe(projectBBoard);
		expect(getProjectState("project-b")?.board).toBe(projectBBoard);
		// A local edit is not a hydration: the revision it was reconciled against stands.
		expect(getProjectState("project-a")?.revision).toBe(1);
	});

	it("writes a local session edit into that project's entry only", () => {
		applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 1));
		applyProjectWorkspaceState("project-b", createWorkspaceState("project-b", 1));

		updateProjectSessions("project-a", (currentSessions) => ({
			...currentSessions,
			taskA2: createSessionSummary("taskA2", 30),
		}));

		expect(getProjectState("project-a")?.sessions.taskA2?.updatedAt).toBe(30);
		expect(getProjectState("project-b")?.sessions).toEqual({});
	});

	it("evicts the least recently used project but keeps the one on screen", () => {
		setProjectStateCacheLimit(2);
		expect(readProjectStateCacheLimit()).toBe(2);

		activateProjectState("project-a");
		applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 1));
		activateProjectState("project-b");
		applyProjectWorkspaceState("project-b", createWorkspaceState("project-b", 1));
		activateProjectState("project-a");
		activateProjectState("project-c");
		applyProjectWorkspaceState("project-c", createWorkspaceState("project-c", 1));

		expect(getProjectState("project-b")).toBeNull();
		expect(hasHydratedProjectState("project-a")).toBe(true);
		expect(hasHydratedProjectState("project-c")).toBe(true);
	});

	it("never evicts the project on screen, even when a newer project is cached", () => {
		activateProjectState("project-a");
		applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 1));
		// The runtime is still streaming project B while A is on screen (a cached switch back).
		applyProjectWorkspaceState("project-b", createWorkspaceState("project-b", 1));

		setProjectStateCacheLimit(1);

		expect(getProjectState("project-a")).not.toBeNull();
		expect(getProjectState("project-b")).toBeNull();
	});

	it("drops a removed project's state", () => {
		activateProjectState("project-a");
		applyProjectWorkspaceState("project-a", createWorkspaceState("project-a", 1));

		deleteProjectState("project-a");

		expect(getProjectState("project-a")).toBeNull();
	});
});
