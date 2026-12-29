// `saveState` is the one seam that writes `sessions.json`. Its terminal-manager overlay used to
// write the startup-hydrated copy of every Cline task back over the payload, which is what reverted
// a resumed card's spend (and every other summary field) on the next browser save.
import { beforeEach, describe, expect, it, vi } from "vitest";

const workspaceStateMocks = vi.hoisted(() => ({
	saveWorkspaceState: vi.fn(),
	WorkspaceStateConflictError: class WorkspaceStateConflictError extends Error {},
}));

vi.mock("../../../src/state/workspace-state.js", () => ({
	invalidateGitRepositoryInfo: vi.fn(),
	listWorkspaceIndexEntries: vi.fn(async () => []),
	loadWorkspaceBoardById: vi.fn(),
	loadWorkspaceContext: vi.fn(),
	saveWorkspaceState: workspaceStateMocks.saveWorkspaceState,
	WorkspaceStateConflictError: workspaceStateMocks.WorkspaceStateConflictError,
}));

import type {
	RuntimeBoardData,
	RuntimeTaskSessionSummary,
	RuntimeWorkspaceStateResponse,
	RuntimeWorkspaceStateSaveRequest,
} from "../../../src/core/api-contract";
import { createWorkspaceApi } from "../../../src/trpc/workspace-api";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "ffb74",
		state: "idle",
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: 1,
		lastOutputAt: 1,
		reviewReason: null,
		exitCode: null,
		lastHookAt: 1,
		latestHookActivity: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
		...overrides,
	};
}

function createBoard(): RuntimeBoardData {
	return {
		columns: [{ id: "backlog", title: "Backlog", cards: [] }],
		dependencies: [],
	};
}

function createSavedState(payload: RuntimeWorkspaceStateSaveRequest): RuntimeWorkspaceStateResponse {
	return {
		repoPath: "/tmp/repo",
		statePath: "/tmp/state",
		git: { currentBranch: "main", defaultBranch: "main", branches: ["main"] },
		board: payload.board,
		sessions: payload.sessions,
		revision: 2,
	};
}

function createSaveRequest(sessions: Record<string, RuntimeTaskSessionSummary>): RuntimeWorkspaceStateSaveRequest {
	return {
		board: createBoard(),
		sessions,
		expectedRevision: 1,
	};
}

describe("createWorkspaceApi saveState", () => {
	beforeEach(() => {
		workspaceStateMocks.saveWorkspaceState.mockReset();
		workspaceStateMocks.saveWorkspaceState.mockImplementation(async (_cwd, payload) => createSavedState(payload));
	});

	function createApi(options: { hydrated: RuntimeTaskSessionSummary[]; live?: string[] }) {
		const terminalManager = {
			listSummaries: () => options.hydrated,
			isTaskSessionLive: (taskId: string) => (options.live ?? []).includes(taskId),
		};
		return createWorkspaceApi({
			ensureTerminalManagerForWorkspace: vi.fn(async () => terminalManager as never),
			getScopedClineTaskSessionService: vi.fn(),
			broadcastRuntimeWorkspaceStateUpdated: vi.fn(),
			broadcastRuntimeProjectsUpdated: vi.fn(),
			buildWorkspaceStateSnapshot: vi.fn(),
		});
	}

	it("keeps a newer Cline summary instead of the copy the manager hydrated at startup", async () => {
		const api = createApi({ hydrated: [createSummary({ updatedAt: 100 })] });

		const response = await api.saveState(
			{ workspaceId: "casabot-meetbot", workspacePath: "/tmp/repo" },
			createSaveRequest({
				ffb74: createSummary({ updatedAt: 200, carriedCostUsd: 1.29802164 }),
			}),
		);

		expect(response.sessions.ffb74?.updatedAt).toBe(200);
		expect(response.sessions.ffb74?.carriedCostUsd).toBe(1.29802164);
	});

	it("lets a session the manager is running win over a newer payload entry", async () => {
		const api = createApi({
			hydrated: [createSummary({ updatedAt: 100, state: "running" })],
			live: ["ffb74"],
		});

		const response = await api.saveState(
			{ workspaceId: "casabot-meetbot", workspacePath: "/tmp/repo" },
			createSaveRequest({ ffb74: createSummary({ updatedAt: 200, state: "idle" }) }),
		);

		expect(response.sessions.ffb74?.state).toBe("running");
	});

	it("adds a task the manager knows and the payload does not", async () => {
		const api = createApi({ hydrated: [createSummary({ taskId: "other", updatedAt: 100 })] });

		const response = await api.saveState(
			{ workspaceId: "casabot-meetbot", workspacePath: "/tmp/repo" },
			createSaveRequest({ ffb74: createSummary({ updatedAt: 200 }) }),
		);

		expect(response.sessions.other?.taskId).toBe("other");
	});
});
