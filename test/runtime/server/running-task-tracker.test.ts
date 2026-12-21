import { describe, expect, it } from "vitest";

import type { RuntimeProjectSummary, RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import { createHomeAgentSessionId } from "../../../src/core/home-agent-session";
import {
	buildProjectActivitySignature,
	createRunningTaskTracker,
	withRunningTaskCounts,
} from "../../../src/server/running-task-tracker";
import { HOME_TERMINAL_TASK_ID } from "../../../src/terminal/shell-session-task-id";

function session(taskId: string, state: RuntimeTaskSessionSummary["state"]): RuntimeTaskSessionSummary {
	return {
		taskId,
		state,
		agentId: null,
		workspacePath: null,
		pid: null,
		startedAt: null,
		updatedAt: 0,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
	};
}

function project(id: string): RuntimeProjectSummary {
	return {
		id,
		name: id,
		path: `/projects/${id}`,
		taskCounts: { backlog: 0, in_progress: 0, review: 0, trash: 0 },
		runningTaskCount: 0,
	};
}

describe("createRunningTaskTracker", () => {
	it("counts only the tasks with a turn in flight, per project", () => {
		const tracker = createRunningTaskTracker();
		tracker.note("project-a", session("task-a", "running"));
		tracker.note("project-a", session("task-b", "running"));
		tracker.note("project-a", session("task-c", "awaiting_review"));
		tracker.note("project-b", session("task-d", "running"));

		expect(tracker.count("project-a")).toBe(2);
		expect(tracker.count("project-b")).toBe(1);
		expect(tracker.count("project-c")).toBe(0);
	});

	it("is idempotent when the same running summary is reported again", () => {
		// Both owners re-emit a summary on unrelated updates; a number counter would drift here.
		const tracker = createRunningTaskTracker();
		tracker.note("project-a", session("task-a", "running"));
		tracker.note("project-a", session("task-a", "running"));

		expect(tracker.count("project-a")).toBe(1);
	});

	it("clears the count when the turn settles", () => {
		const tracker = createRunningTaskTracker();
		tracker.note("project-a", session("task-a", "running"));
		tracker.note("project-a", session("task-a", "awaiting_review"));
		tracker.note("project-a", session("task-b", "running"));
		tracker.note("project-a", session("task-b", "idle"));

		expect(tracker.count("project-a")).toBe(0);
	});

	it("never counts the home agent chat or a shell terminal", () => {
		const tracker = createRunningTaskTracker();
		tracker.note("project-a", session("task-a", "running"));
		const homeAgentTaskId = createHomeAgentSessionId("project-a", "cline");
		tracker.note("project-a", session(homeAgentTaskId, "running"));
		tracker.note("project-a", session(HOME_TERMINAL_TASK_ID, "running"));

		expect(tracker.count("project-a")).toBe(1);
	});

	it("forgets a disposed project and clears on shutdown", () => {
		const tracker = createRunningTaskTracker();
		tracker.note("project-a", session("task-a", "running"));
		tracker.note("project-b", session("task-b", "running"));

		tracker.forget("project-a");
		expect(tracker.count("project-a")).toBe(0);
		expect(tracker.count("project-b")).toBe(1);

		tracker.clear();
		expect(tracker.count("project-b")).toBe(0);
	});
});

describe("withRunningTaskCounts", () => {
	it("stamps each project with its own live count", () => {
		const counts: Record<string, number> = { "project-a": 2, "project-b": 0 };
		const projects = withRunningTaskCounts([project("project-a"), project("project-b")], (id) => counts[id] ?? 0);

		expect(projects.map((item) => [item.id, item.runningTaskCount])).toEqual([
			["project-a", 2],
			["project-b", 0],
		]);
	});

	it("reports zero for a project without a live count and keeps the disk-derived fields", () => {
		const projects = withRunningTaskCounts([project("project-a")], () => 0);

		expect(projects[0]?.runningTaskCount).toBe(0);
		expect(projects[0]?.path).toBe("/projects/project-a");
	});

	it("does not mutate the input summaries", () => {
		const input = [project("project-a")];
		withRunningTaskCounts(input, () => 3);

		expect(input[0]?.runningTaskCount).toBe(0);
	});
});

describe("buildProjectActivitySignature", () => {
	it("changes when only the running count changes", () => {
		// A finished turn leaves every column count as it was; if the signature ignored the
		// running count, the dedupe would swallow the frame and the spinner would stay lit.
		const idle = [project("project-a")];
		const running = [{ ...project("project-a"), runningTaskCount: 1 }];

		expect(buildProjectActivitySignature(idle)).not.toBe(buildProjectActivitySignature(running));
	});

	it("is stable for an unchanged payload", () => {
		expect(buildProjectActivitySignature([project("project-a"), project("project-b")])).toBe(
			buildProjectActivitySignature([project("project-a"), project("project-b")]),
		);
	});

	it("distinguishes projects by id and column counts", () => {
		const withBacklog = [
			{ ...project("project-a"), taskCounts: { backlog: 1, in_progress: 0, review: 0, trash: 0 } },
		];

		expect(buildProjectActivitySignature([project("project-a")])).not.toBe(
			buildProjectActivitySignature(withBacklog),
		);
	});
});
