import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { RuntimeBoardData, RuntimeTaskSessionSummary } from "../../src/core/api-contract";
import { shutdownRuntimeServer } from "../../src/server/shutdown-coordinator";
import { loadWorkspaceState, saveWorkspaceState } from "../../src/state/workspace-state";
import type { TerminalSessionManager } from "../../src/terminal/session-manager";
import {
	settleRestartedSessionSummary,
	TASK_SESSION_RESTART_NOTE,
} from "../../src/terminal/session-summary-settlement";
import { createGitTestEnv } from "../utilities/git-env";
import { createTempDir } from "../utilities/temp-dir";

async function withTemporaryHome<T>(run: () => Promise<T>): Promise<T> {
	const { path: tempHome, cleanup } = createTempDir("kanban-home-shutdown-");
	const previousHome = process.env.HOME;
	const previousUserProfile = process.env.USERPROFILE;
	process.env.HOME = tempHome;
	process.env.USERPROFILE = tempHome;
	try {
		return await run();
	} finally {
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		if (previousUserProfile === undefined) {
			delete process.env.USERPROFILE;
		} else {
			process.env.USERPROFILE = previousUserProfile;
		}
		cleanup();
	}
}

function initGitRepository(path: string): void {
	const init = spawnSync("git", ["init"], {
		cwd: path,
		stdio: "ignore",
		env: createGitTestEnv(),
	});
	if (init.status !== 0) {
		throw new Error(`Failed to initialize git repository at ${path}`);
	}
}

function createCard(taskId: string) {
	return {
		id: taskId,
		title: `Task ${taskId}`,
		prompt: `Task ${taskId}`,
		startInPlanMode: false,
		baseRef: "main",
		createdAt: Date.now(),
		updatedAt: Date.now(),
	};
}

function createBoard(taskIds: { inProgress?: string[]; review?: string[] }): RuntimeBoardData {
	return {
		columns: [
			{ id: "backlog", title: "Backlog", cards: [] },
			{
				id: "in_progress",
				title: "In Progress",
				cards: (taskIds.inProgress ?? []).map((taskId) => createCard(taskId)),
			},
			{
				id: "review",
				title: "Review",
				cards: (taskIds.review ?? []).map((taskId) => createCard(taskId)),
			},
			{ id: "trash", title: "Done", cards: [] },
		],
		dependencies: [],
	};
}

function createSession(taskId: string, state: "running" | "awaiting_review" | "idle"): RuntimeTaskSessionSummary {
	return {
		taskId,
		state,
		agentId: "codex",
		workspacePath: `/tmp/${taskId}`,
		pid: state === "idle" ? null : 1234,
		startedAt: state === "idle" ? null : Date.now() - 1_000,
		updatedAt: Date.now(),
		lastOutputAt: state === "idle" ? null : Date.now(),
		reviewReason: state === "awaiting_review" ? "hook" : null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
	};
}

describe.sequential("shutdown coordinator integration", () => {
	it("keeps open cards, their columns and their worktrees across a restart", async () => {
		await withTemporaryHome(async () => {
			const { path: sandboxRoot, cleanup } = createTempDir("kanban-shutdown-scope-");
			try {
				const managedProjectPath = join(sandboxRoot, "managed-project");
				const indexedProjectPath = join(sandboxRoot, "indexed-project");
				mkdirSync(managedProjectPath, { recursive: true });
				mkdirSync(indexedProjectPath, { recursive: true });
				initGitRepository(managedProjectPath);
				initGitRepository(indexedProjectPath);

				const managedInitial = await loadWorkspaceState(managedProjectPath);
				await saveWorkspaceState(managedProjectPath, {
					board: createBoard({
						inProgress: ["managed-running", "managed-missing-session"],
						review: ["managed-idle"],
					}),
					sessions: {
						"managed-running": createSession("managed-running", "running"),
						"managed-idle": createSession("managed-idle", "idle"),
					},
					expectedRevision: managedInitial.revision,
				});

				const indexedInitial = await loadWorkspaceState(indexedProjectPath);
				await saveWorkspaceState(indexedProjectPath, {
					board: createBoard({
						inProgress: ["indexed-missing-session"],
						review: ["indexed-awaiting-review"],
					}),
					sessions: {
						"indexed-awaiting-review": createSession("indexed-awaiting-review", "awaiting_review"),
					},
					expectedRevision: indexedInitial.revision,
				});

				let didCloseRuntimeServer = false;
				const managedTerminalManager = {
					// What the real manager returns for a live session: settled for the restart.
					settleSessionsForShutdown: () => [
						settleRestartedSessionSummary(createSession("managed-running", "running")),
					],
				} as unknown as TerminalSessionManager;
				await shutdownRuntimeServer({
					workspaceRegistry: {
						listManagedWorkspaces: () => [
							{
								workspaceId: "managed-project",
								workspacePath: managedProjectPath,
								terminalManager: managedTerminalManager,
							},
						],
					},
					warn: () => {},
					closeRuntimeServer: async () => {
						didCloseRuntimeServer = true;
					},
				});

				expect(didCloseRuntimeServer).toBe(true);

				const managedAfter = await loadWorkspaceState(managedProjectPath);
				const managedInProgress =
					managedAfter.board.columns.find((column) => column.id === "in_progress")?.cards ?? [];
				const managedReview = managedAfter.board.columns.find((column) => column.id === "review")?.cards ?? [];
				const managedTrash = managedAfter.board.columns.find((column) => column.id === "trash")?.cards ?? [];
				// A restart is not a session death: every open card keeps the column the user left
				// it in, and nothing is moved to Done.
				expect(managedInProgress.map((card) => card.id).sort()).toEqual(
					["managed-missing-session", "managed-running"].sort(),
				);
				expect(managedReview.map((card) => card.id)).toEqual(["managed-idle"]);
				expect(managedTrash).toEqual([]);
				// The turn that was running was cut short, so it settles to `idle` and says so...
				const settledRunning = managedAfter.sessions["managed-running"];
				expect(settledRunning?.state).toBe("idle");
				expect(settledRunning?.reviewReason).toBeNull();
				expect(settledRunning?.pid).toBeNull();
				expect(settledRunning?.warningMessage).toBe(TASK_SESSION_RESTART_NOTE);
				// ...while a summary that was not live is left exactly as it was.
				expect(managedAfter.sessions["managed-idle"]?.state).toBe("idle");
				expect(managedAfter.sessions["managed-idle"]?.warningMessage ?? null).toBeNull();
				expect(managedAfter.sessions["managed-missing-session"]).toBeUndefined();

				// A project this runtime does not manage belongs to another Kanban instance:
				// its cards, sessions and worktrees must be left exactly as they were.
				const indexedAfter = await loadWorkspaceState(indexedProjectPath);
				const indexedTrash = indexedAfter.board.columns.find((column) => column.id === "trash")?.cards ?? [];
				expect(indexedTrash).toEqual([]);
				const indexedInProgress =
					indexedAfter.board.columns.find((column) => column.id === "in_progress")?.cards ?? [];
				expect(indexedInProgress.map((card) => card.id)).toEqual(["indexed-missing-session"]);
				const indexedReview = indexedAfter.board.columns.find((column) => column.id === "review")?.cards ?? [];
				expect(indexedReview.map((card) => card.id)).toEqual(["indexed-awaiting-review"]);
				expect(indexedAfter.sessions["indexed-awaiting-review"]?.state).toBe("awaiting_review");
			} finally {
				cleanup();
			}
		});
	}, 30_000);
});
