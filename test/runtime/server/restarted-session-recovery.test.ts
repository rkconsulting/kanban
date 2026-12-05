import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import type { RuntimeBoardData, RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import { recoverRestartedWorkspaceSessions } from "../../../src/server/restarted-session-recovery";
import { loadWorkspaceState, saveWorkspaceState } from "../../../src/state/workspace-state";
import { TASK_SESSION_RESTART_NOTE } from "../../../src/terminal/session-summary-settlement";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

function createBoard(): RuntimeBoardData {
	return {
		columns: [
			{ id: "backlog", title: "Backlog", cards: [] },
			{ id: "in_progress", title: "In Progress", cards: [] },
			{ id: "review", title: "Review", cards: [] },
			{ id: "trash", title: "Done", cards: [] },
		],
		dependencies: [],
	};
}

function createSession(taskId: string, overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId,
		state: "running",
		agentId: "claude",
		workspacePath: "/tmp/worktree",
		pid: 4321,
		startedAt: 1_000,
		updatedAt: 2_000,
		lastOutputAt: 1_900,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		...overrides,
	};
}

function initGitRepository(path: string): void {
	mkdirSync(path, { recursive: true });
	const init = spawnSync("git", ["init"], {
		cwd: path,
		stdio: "ignore",
		env: createGitTestEnv(),
	});
	if (init.status !== 0) {
		throw new Error(`Failed to initialize git repository at ${path}`);
	}
}

describe.sequential("restarted session recovery", () => {
	it("settles sessions a crash left running and persists them", async () => {
		const previousHome = process.env.HOME;
		const previousUserProfile = process.env.USERPROFILE;
		const { path: tempHome, cleanup: cleanupHome } = createTempDir("kanban-home-recovery-");
		const { path: sandboxRoot, cleanup: cleanupSandbox } = createTempDir("kanban-recovery-project-");
		process.env.HOME = tempHome;
		process.env.USERPROFILE = tempHome;
		try {
			const projectPath = join(sandboxRoot, "project");
			initGitRepository(projectPath);

			const initial = await loadWorkspaceState(projectPath);
			await saveWorkspaceState(projectPath, {
				board: createBoard(),
				sessions: {
					// What a SIGKILL leaves behind: an active turn nobody is running any more.
					"task-running": createSession("task-running"),
					"task-review": createSession("task-review", {
						state: "awaiting_review",
						reviewReason: "hook",
					}),
					"task-idle": createSession("task-idle", {
						state: "idle",
						pid: null,
						startedAt: null,
						updatedAt: 1_500,
					}),
				},
				expectedRevision: initial.revision,
			});

			const loaded = await loadWorkspaceState(projectPath);
			const recovered = await recoverRestartedWorkspaceSessions(projectPath, loaded.sessions);

			expect(recovered["task-running"]?.state).toBe("idle");
			expect(recovered["task-running"]?.pid).toBeNull();
			expect(recovered["task-running"]?.warningMessage).toBe(TASK_SESSION_RESTART_NOTE);
			// A finished turn keeps its review state; only its dead pid is cleared.
			expect(recovered["task-review"]?.state).toBe("awaiting_review");
			expect(recovered["task-review"]?.reviewReason).toBe("hook");
			expect(recovered["task-review"]?.pid).toBeNull();
			// Nothing to settle, nothing touched.
			expect(recovered["task-idle"]).toBe(loaded.sessions["task-idle"]);

			// The point of persisting: another process reading the record sees the truth too.
			const persisted = await loadWorkspaceState(projectPath);
			expect(persisted.sessions["task-running"]?.state).toBe("idle");
			expect(persisted.sessions["task-running"]?.warningMessage).toBe(TASK_SESSION_RESTART_NOTE);
			expect(persisted.sessions["task-review"]?.pid).toBeNull();

			// A second pass has no work to do and does not rewrite the record.
			const again = await recoverRestartedWorkspaceSessions(projectPath, persisted.sessions);
			expect(again).toBe(persisted.sessions);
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
			cleanupSandbox();
			cleanupHome();
		}
	}, 30_000);
});
