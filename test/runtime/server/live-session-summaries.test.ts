import { describe, expect, it } from "vitest";

import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import { createLiveSessionSummaries } from "../../../src/server/live-session-summaries";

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

describe("live session summaries", () => {
	it("keeps one summary per task per project", () => {
		const store = createLiveSessionSummaries();
		store.note("workspace-1", createSummary("task-1", { state: "running", updatedAt: 10 }));
		store.note("workspace-1", createSummary("task-1", { state: "awaiting_review", updatedAt: 20 }));
		store.note("workspace-2", createSummary("task-2"));

		expect(store.list("workspace-1").map((summary) => summary.state)).toEqual(["awaiting_review"]);
		expect(store.list("workspace-2").map((summary) => summary.taskId)).toEqual(["task-2"]);
		expect(store.workspaceIds().sort()).toEqual(["workspace-1", "workspace-2"]);
	});

	it("never lets an older summary overwrite a newer one", () => {
		const store = createLiveSessionSummaries();
		store.note("workspace-1", createSummary("task-1", { state: "failed", updatedAt: 50 }));
		store.note("workspace-1", createSummary("task-1", { state: "running", updatedAt: 10 }));

		expect(store.list("workspace-1")[0]?.state).toBe("failed");
	});

	it("drops a disposed project and reports no summaries for it", () => {
		const store = createLiveSessionSummaries();
		store.note("workspace-1", createSummary("task-1"));
		store.forget("workspace-1");

		expect(store.list("workspace-1")).toEqual([]);
		expect(store.workspaceIds()).toEqual([]);
	});
});
