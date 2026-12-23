import { describe, expect, it } from "vitest";

import type { RuntimeProjectSummary, RuntimeTaskSessionSummary } from "@/runtime/types";
import { collectTaskAttentionItems } from "@/utils/cross-project-attention";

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

function createProject(id: string, name: string): RuntimeProjectSummary {
	return {
		id,
		path: `/tmp/${name}`,
		name,
		taskCounts: { backlog: 0, in_progress: 0, review: 0, trash: 0 },
		runningTaskCount: 0,
	};
}

describe("collectTaskAttentionItems", () => {
	const projects = [createProject("workspace-a", "Alpha"), createProject("workspace-b", "Beta")];

	it("surfaces a turn guard in project B while project A is open", () => {
		const items = collectTaskAttentionItems({
			sessionsByWorkspaceId: {
				"workspace-b": {
					"task-b": createSummary("task-b", {
						pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 7.42, at: 5 },
					}),
				},
			},
			projects,
			activeWorkspaceId: "workspace-a",
			resolveActiveProjectTaskTitle: () => null,
		});

		expect(items).toHaveLength(1);
		expect(items[0]).toMatchObject({
			kind: "guard",
			workspaceId: "workspace-b",
			projectName: "Beta",
			taskId: "task-b",
		});
		expect(items[0]?.message).toContain("$7.42");
		// Another project's board is not loaded, so there is no title to claim.
		expect(items[0]?.taskTitle).toBeNull();
	});

	it("resolves the card title only for the open project", () => {
		const items = collectTaskAttentionItems({
			sessionsByWorkspaceId: {
				"workspace-a": {
					"task-a": createSummary("task-a", { state: "failed", warningMessage: "Provider returned error" }),
				},
				"workspace-b": { "task-b": createSummary("task-b", { state: "failed" }) },
			},
			projects,
			activeWorkspaceId: "workspace-a",
			resolveActiveProjectTaskTitle: (taskId) => (taskId === "task-a" ? "Fix the parser" : null),
		});

		expect(items.map((item) => item.taskTitle)).toEqual(["Fix the parser", null]);
		expect(items.map((item) => item.message)).toEqual(["Provider returned error", "The turn failed."]);
	});

	it("orders a guard ahead of a failure and a failure ahead of a queued message", () => {
		const items = collectTaskAttentionItems({
			sessionsByWorkspaceId: {
				"workspace-a": {
					"task-queued": createSummary("task-queued", { queuedTurnAt: 30 }),
					"task-failed": createSummary("task-failed", { state: "failed", updatedAt: 20 }),
					"task-guard": createSummary("task-guard", {
						pendingGuard: {
							kind: "repeat",
							toolName: "editor",
							detail: "README.md",
							repeats: 5,
							threshold: 5,
							at: 10,
						},
					}),
				},
			},
			projects,
			activeWorkspaceId: "workspace-a",
			resolveActiveProjectTaskTitle: () => null,
		});

		expect(items.map((item) => item.kind)).toEqual(["guard", "failed", "queued"]);
	});

	it("ignores running turns and the synthetic agent/shell sessions", () => {
		const items = collectTaskAttentionItems({
			sessionsByWorkspaceId: {
				"workspace-a": {
					"task-running": createSummary("task-running", { state: "running" }),
					"__home_agent__:workspace-a:cline": createSummary("__home_agent__:workspace-a:cline", {
						state: "failed",
					}),
					"__detail_terminal__:task-running": createSummary("__detail_terminal__:task-running", {
						state: "failed",
					}),
				},
			},
			projects,
			activeWorkspaceId: "workspace-a",
			resolveActiveProjectTaskTitle: () => null,
		});

		expect(items).toEqual([]);
	});

	it("does not surface a queued message while the turn it will resume is running", () => {
		const items = collectTaskAttentionItems({
			sessionsByWorkspaceId: {
				"workspace-a": { "task-a": createSummary("task-a", { state: "running", queuedTurnAt: 30 }) },
			},
			projects,
			activeWorkspaceId: "workspace-a",
			resolveActiveProjectTaskTitle: () => null,
		});

		expect(items).toEqual([]);
	});
});
