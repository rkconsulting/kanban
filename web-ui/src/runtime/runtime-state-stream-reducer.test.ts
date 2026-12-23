import { describe, expect, it } from "vitest";

import {
	createInitialRuntimeStateStreamStore,
	type RuntimeStateStreamStore,
	runtimeStateStreamReducer,
} from "@/runtime/runtime-state-stream-reducer";
import type { RuntimeTaskSessionSummary, RuntimeWorkspaceStateResponse } from "@/runtime/types";

function createSummary(taskId: string, overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId,
		state: "idle",
		agentId: "cline",
		workspacePath: "/tmp/repo",
		pid: null,
		startedAt: null,
		updatedAt: 1_000,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		...overrides,
	};
}

function createWorkspaceState(sessions: Record<string, RuntimeTaskSessionSummary> = {}): RuntimeWorkspaceStateResponse {
	return {
		repoPath: "/tmp/repo",
		statePath: "/tmp/repo/.cline/kanban",
		git: { currentBranch: "main", defaultBranch: "main", branches: ["main"] },
		board: { columns: [], dependencies: [] },
		sessions,
		revision: 1,
	};
}

function openProjectA(): RuntimeStateStreamStore {
	const initial = createInitialRuntimeStateStreamStore("workspace-a");
	return runtimeStateStreamReducer(initial, {
		type: "snapshot",
		payload: {
			type: "snapshot",
			currentProjectId: "workspace-a",
			projects: [],
			workspaceState: createWorkspaceState(),
			workspaceMetadata: null,
			clineSessionContextVersion: 0,
		},
	});
}

describe("runtime state stream reducer cross-project sessions", () => {
	it("keeps a session frame for a project that is not open", () => {
		const next = runtimeStateStreamReducer(openProjectA(), {
			type: "task_sessions_updated",
			workspaceId: "workspace-b",
			summaries: [createSummary("task-b", { pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 4.25, at: 3 } })],
		});

		expect(next.sessionsByWorkspaceId["workspace-b"]?.["task-b"]?.pendingGuard).toMatchObject({ spentUsd: 4.25 });
		// The open project's board copy is untouched by another project's frame.
		expect(next.workspaceState?.sessions).toEqual({});
	});

	it("mirrors a frame for the open project into workspaceState", () => {
		const next = runtimeStateStreamReducer(openProjectA(), {
			type: "task_sessions_updated",
			workspaceId: "workspace-a",
			summaries: [createSummary("task-a", { state: "running" })],
		});

		expect(next.sessionsByWorkspaceId["workspace-a"]?.["task-a"]?.state).toBe("running");
		expect(next.workspaceState?.sessions["task-a"]?.state).toBe("running");
	});

	it("keeps every project's state across a requested workspace change", () => {
		const withOtherProject = runtimeStateStreamReducer(openProjectA(), {
			type: "task_sessions_updated",
			workspaceId: "workspace-b",
			summaries: [createSummary("task-b", { state: "failed" })],
		});
		const afterSwitch = runtimeStateStreamReducer(withOtherProject, { type: "requested_workspace_changed" });

		expect(afterSwitch.workspaceState).toBeNull();
		expect(afterSwitch.sessionsByWorkspaceId["workspace-b"]?.["task-b"]?.state).toBe("failed");
	});

	it("does not recreate an untouched project's slice", () => {
		const withOtherProject = runtimeStateStreamReducer(openProjectA(), {
			type: "task_sessions_updated",
			workspaceId: "workspace-a",
			summaries: [createSummary("task-a")],
		});
		const projectASlice = withOtherProject.sessionsByWorkspaceId["workspace-a"];
		const afterOtherProjectFrame = runtimeStateStreamReducer(withOtherProject, {
			type: "task_sessions_updated",
			workspaceId: "workspace-b",
			summaries: [createSummary("task-b")],
		});

		expect(afterOtherProjectFrame.sessionsByWorkspaceId["workspace-a"]).toBe(projectASlice);
	});

	it("records the snapshot's sessions under the open project", () => {
		const initial = createInitialRuntimeStateStreamStore("workspace-a");
		const next = runtimeStateStreamReducer(initial, {
			type: "snapshot",
			payload: {
				type: "snapshot",
				currentProjectId: "workspace-a",
				projects: [],
				workspaceState: createWorkspaceState({ "task-a": createSummary("task-a", { state: "running" }) }),
				workspaceMetadata: null,
				clineSessionContextVersion: 0,
			},
		});

		expect(next.sessionsByWorkspaceId["workspace-a"]?.["task-a"]?.state).toBe("running");
	});
});
