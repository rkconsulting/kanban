import { describe, expect, it, vi } from "vitest";

import { createTaskHandoffTool } from "../../../src/cline-sdk/task-handoff-tool";
import type { CreatedTask } from "../../../src/workspace/task-board-client";

const ORIGIN = "/projects/origin";
const TARGET = "/projects/target";

function brief(): string {
	return [
		"## Goal",
		"Rotate the signing key without downtime.",
		"## Decisions already made",
		"Two-phase rollout; the old key stays valid for a day.",
		"## Scope here",
		"deploy/keys and the runbook.",
		"## Out of scope",
		"The origin repo's client code.",
		"## Contract",
		"Env var SIGNING_KEY_ID is read by both sides.",
		"## Acceptance",
		"Both keys validate during the window; the runbook names the rollback.",
	].join("\n");
}

function createdTask(id: string): CreatedTask {
	return {
		id,
		column: "backlog",
		workspacePath: TARGET,
		projectId: "ws-target",
		projectName: "target",
		url: `http://127.0.0.1:3484/ws-target?task=${id}`,
		title: `Follow-up ${id}`,
		prompt: "prompt",
		baseRef: "main",
		startInPlanMode: false,
		autoReviewEnabled: false,
		autoReviewMode: "commit",
	};
}

function createTool(overrides: { autoStart: boolean; maxTasksPerCall?: number } = { autoStart: true }) {
	const create = vi.fn(async () => createdTask("new-1"));
	const start = vi.fn(async () => ({
		ok: true as const,
		workspacePath: TARGET,
		moved: true,
		sessionStarted: true,
		task: { id: "new-1", prompt: "p", column: "in_progress" as const, workspacePath: TARGET },
	}));
	const writeHandoff = vi.fn(async (record: unknown) => record as never);
	const tool = createTaskHandoffTool({
		taskId: "origin-1",
		worktreePath: `${ORIGIN}/.worktree`,
		repoPath: ORIGIN,
		create,
		// Identity keeps the fixture paths meaningful: the same-project guard compares them as-is.
		resolveTargetRepoPath: async (path: string) => path,
		start,
		writeHandoff,
		findOriginWorkspaceId: async () => "ws-origin",
		loadPolicy: async () => ({
			autoStart: overrides.autoStart,
			maxTasksPerCall: overrides.maxTasksPerCall ?? 4,
		}),
	});
	return { tool, create, start, writeHandoff };
}

function input(overrides: Record<string, unknown> = {}) {
	return { tasks: [{ projectPath: TARGET, brief: brief(), title: "Follow-up" }], ...overrides };
}

describe("task_handoff tool", () => {
	it("refuses a thin brief before creating anything", async () => {
		const { tool, create } = createTool();
		await expect(
			tool.execute(input({ tasks: [{ projectPath: TARGET, brief: "short" }] }), {} as never),
		).rejects.toThrow(/missing section/u);
		expect(create).not.toHaveBeenCalled();
	});

	it("refuses the origin project itself", async () => {
		const { tool } = createTool();
		await expect(
			tool.execute(input({ tasks: [{ projectPath: ORIGIN, brief: brief() }] }), {} as never),
		).rejects.toThrow(/same project/u);
	});

	it("creates, links, auto-starts and returns the link", async () => {
		const { tool, start, writeHandoff } = createTool();
		const result = (await tool.execute(input(), {} as never)) as Record<string, unknown>;
		expect(result).toMatchObject({
			ok: true,
			originTaskId: "origin-1",
			autoStart: true,
			autoStartSource: "project",
		});
		expect(start).toHaveBeenCalledWith(expect.objectContaining({ taskId: "new-1", projectPath: TARGET }));
		expect(writeHandoff).toHaveBeenCalledWith(
			expect.objectContaining({ originTaskId: "origin-1", targetTaskId: "new-1" }),
		);
		expect((result.tasks as Array<Record<string, unknown>>)[0]).toMatchObject({
			taskId: "new-1",
			url: "http://127.0.0.1:3484/ws-target?task=new-1",
			started: true,
		});
	});

	it("does not start anything when the project's policy is off", async () => {
		const { tool, start } = createTool({ autoStart: false });
		const result = (await tool.execute(input(), {} as never)) as Record<string, unknown>;
		expect(result).toMatchObject({ autoStart: false, autoStartSource: "project" });
		expect(start).not.toHaveBeenCalled();
		expect((result.tasks as Array<Record<string, unknown>>)[0]).toMatchObject({ started: false });
	});

	it("honours an explicit override in either direction", async () => {
		const off = createTool({ autoStart: false });
		expect(await off.tool.execute(input({ autoStart: true }), {} as never)).toMatchObject({
			autoStart: true,
			autoStartSource: "override",
		});
		expect(off.start).toHaveBeenCalledTimes(1);

		const on = createTool({ autoStart: true });
		expect(await on.tool.execute(input({ autoStart: false }), {} as never)).toMatchObject({
			autoStart: false,
			autoStartSource: "override",
		});
		expect(on.start).not.toHaveBeenCalled();
	});

	it("keeps the cap on auto-started work only", async () => {
		const { tool } = createTool({ autoStart: true, maxTasksPerCall: 1 });
		await expect(
			tool.execute(
				input({
					tasks: [
						{ projectPath: TARGET, brief: brief() },
						{ projectPath: `${TARGET}-2`, brief: brief() },
					],
				}),
				{} as never,
			),
		).rejects.toThrow(/at most 1 handed-off tasks/u);

		const noAutoStart = createTool({ autoStart: false });
		await expect(
			noAutoStart.tool.execute(
				input({
					autoStart: false,
					tasks: [
						{ projectPath: TARGET, brief: brief() },
						{ projectPath: `${TARGET}-2`, brief: brief() },
					],
				}),
				{} as never,
			),
		).resolves.toBeDefined();
	});

	it("reports a failed start without losing the task or its link", async () => {
		const { tool, start } = createTool({ autoStart: true });
		start.mockRejectedValueOnce(new Error("no agent configured"));
		const result = (await tool.execute(input(), {} as never)) as Record<string, unknown>;
		expect(result).toMatchObject({ ok: true });
		expect((result.tasks as Array<Record<string, unknown>>)[0]).toMatchObject({
			started: false,
			startError: "no agent configured",
		});
	});

	it("reports the tasks it created when a later one fails", async () => {
		const { tool, create } = createTool({ autoStart: true, maxTasksPerCall: 4 });
		create.mockResolvedValueOnce(createdTask("new-1")).mockRejectedValueOnce(new Error("boom"));
		const result = (await tool.execute(
			input({
				tasks: [
					{ projectPath: TARGET, brief: brief() },
					{ projectPath: `${TARGET}-2`, brief: brief() },
				],
			}),
			{} as never,
		)) as Record<string, unknown>;
		expect(result).toMatchObject({ ok: false, error: "boom" });
		expect((result.tasks as Array<Record<string, unknown>>).map((task) => task.taskId)).toEqual(["new-1"]);
	});
});
