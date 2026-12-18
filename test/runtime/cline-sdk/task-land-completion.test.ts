import type { AgentTool, AgentToolResult } from "@clinebot/shared";
import { describe, expect, it } from "vitest";
import {
	buildTaskLandCompletedTurnPatch,
	isUnfinishedTaskLandOutput,
	readTaskLandCompletion,
	readTaskLandTurnCompletion,
} from "../../../src/cline-sdk/task-land-completion";
import { TASK_LAND_TOOL_NAME } from "../../../src/cline-sdk/task-land-tool";
import { createTaskToolHooks } from "../../../src/cline-sdk/task-tool-hooks";
import type { RuntimeTaskLandResponse } from "../../../src/core/api-contract";

const report = {
	headline: "Land the fix",
	subtitle: "Moves the check.",
	whatChanged: "Added it.",
	nextSteps: "none",
	acceptance: "It survives a reload.",
};

function payload(overrides: Record<string, unknown> = {}): string {
	return JSON.stringify({
		ok: true,
		outcome: "landed",
		message: "Committed and pushed abc1234 to main.",
		commitId: "abc1234",
		committed: true,
		pushed: true,
		conflictFiles: [],
		report,
		outputTail: [],
		...overrides,
	});
}

function landTool(): AgentTool {
	return {
		name: TASK_LAND_TOOL_NAME,
		description: "land",
		inputSchema: {},
		execute: () => ({}),
	};
}

async function runAfterTool(output: unknown, options: { toolName?: string; isError?: boolean } = {}) {
	const hooks = createTaskToolHooks();
	const tool = { ...landTool(), name: options.toolName ?? TASK_LAND_TOOL_NAME };
	const result: AgentToolResult = { output, ...(options.isError ? { isError: true } : {}) };
	// The SDK's afterTool hook is the only place a returned (not thrown) tool result can be
	// marked as an error, which is what keeps the turn for a failed land.
	return await hooks.afterTool?.({
		snapshot: {
			agentId: "agent-1",
			status: "running",
			iteration: 1,
			messages: [],
			pendingToolCalls: [],
			usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
		},
		tool,
		toolCall: { type: "tool-call", toolCallId: "call-1", toolName: tool.name, input: {} },
		input: {},
		result,
		startedAt: new Date(0),
		endedAt: new Date(0),
		durationMs: 0,
	});
}

describe("readTaskLandCompletion", () => {
	it("reads the completion a successful landing reports", () => {
		expect(readTaskLandCompletion(payload())).toEqual({
			outcome: "landed",
			message: "Committed and pushed abc1234 to main.",
		});
	});

	it("accepts the already-up-to-date outcome", () => {
		expect(
			readTaskLandCompletion(payload({ outcome: "nothing-to-do", message: "main was already up to date." })),
		).toEqual({
			outcome: "nothing-to-do",
			message: "main was already up to date.",
		});
	});

	it("ignores a failed or incomplete payload", () => {
		expect(readTaskLandCompletion(payload({ ok: false, outcome: "failed" }))).toBeNull();
		expect(readTaskLandCompletion(payload({ outcome: "conflicted" }))).toBeNull();
		expect(readTaskLandCompletion(payload({ report: undefined }))).toBeNull();
	});

	it("ignores model prose and empty text", () => {
		expect(readTaskLandCompletion("Committed and pushed abc1234 to main.")).toBeNull();
		expect(readTaskLandCompletion("")).toBeNull();
		expect(readTaskLandCompletion(null)).toBeNull();
	});
});

describe("readTaskLandTurnCompletion", () => {
	const result = (overrides: Partial<RuntimeTaskLandResponse> = {}): RuntimeTaskLandResponse => ({
		ok: true,
		outcome: "landed",
		taskId: "task-1",
		baseRef: "main",
		targetBranch: "main",
		committed: true,
		pushed: true,
		rebased: false,
		conflictFiles: [],
		stage: null,
		commitId: "abc1234",
		gitStatus: "pushed",
		message: "Committed and pushed abc1234 to main.",
		...overrides,
	});

	it("reads the completion a landed response carries", () => {
		expect(readTaskLandTurnCompletion(result())).toEqual({
			outcome: "landed",
			message: "Committed and pushed abc1234 to main.",
		});
	});

	it("keeps the turn for a landing that still needs the agent", () => {
		expect(readTaskLandTurnCompletion(result({ ok: false, outcome: "failed" }))).toBeNull();
		expect(readTaskLandTurnCompletion(result({ outcome: "conflicted" }))).toBeNull();
		expect(readTaskLandTurnCompletion(result({ outcome: "aborted" }))).toBeNull();
	});
});

describe("buildTaskLandCompletedTurnPatch", () => {
	const previousHookActivity = {
		activityText: "Using Task land",
		toolName: TASK_LAND_TOOL_NAME,
		toolInputSummary: "headline",
		finalMessage: null,
		hookEventName: "tool_call",
		notificationType: null,
		source: "cline-sdk" as const,
	};

	it("makes the land's line the turn's final message and reports it complete", () => {
		const patch = buildTaskLandCompletedTurnPatch({
			previousHookActivity,
			completion: { outcome: "landed", message: "Committed and pushed abc1234 to main." },
			planOnlyTurn: false,
			canReport: true,
		});

		expect(patch.latestHookActivity).toMatchObject({
			activityText: "Committed and pushed abc1234 to main.",
			finalMessage: "Committed and pushed abc1234 to main.",
			hookEventName: "land_complete",
			toolName: TASK_LAND_TOOL_NAME,
		});
		expect(patch.reportedKanbanStatus).toBe("complete");
		// The checkmarks read the durable land record, so the turn claims no git status itself.
		expect(patch.reportedGitStatus).toBeNull();
	});

	it("says nothing a plan turn could not have observed", () => {
		const patch = buildTaskLandCompletedTurnPatch({
			previousHookActivity,
			completion: { outcome: "landed", message: null },
			planOnlyTurn: false,
			canReport: false,
		});

		expect(patch.reportedKanbanStatus).toBeNull();
		expect(patch.latestHookActivity?.finalMessage).toBe("Task work landed");
	});
});

describe("isUnfinishedTaskLandOutput", () => {
	it("treats any result that is not ok as unfinished", () => {
		expect(isUnfinishedTaskLandOutput({ ok: false, outcome: "conflicted" })).toBe(true);
		expect(isUnfinishedTaskLandOutput({ ok: true, outcome: "landed" })).toBe(false);
		expect(isUnfinishedTaskLandOutput(null)).toBe(false);
		expect(isUnfinishedTaskLandOutput("failed")).toBe(false);
	});
});

describe("createTaskToolHooks", () => {
	it("marks a failed landing as an error so the agent keeps the turn", async () => {
		const result = await runAfterTool({ ok: false, outcome: "conflicted", stage: "integrate" });
		expect(result?.result?.isError).toBe(true);
		// The structure the agent needs to recover is left untouched.
		expect(result?.result?.output).toEqual({ ok: false, outcome: "conflicted", stage: "integrate" });
	});

	it("lets a successful landing end the run", async () => {
		expect(await runAfterTool({ ok: true, outcome: "landed" })).toBeUndefined();
	});

	it("leaves other tools and existing errors alone", async () => {
		expect(await runAfterTool({ ok: false }, { toolName: "run_commands" })).toBeUndefined();
		expect(await runAfterTool({ ok: false }, { isError: true })).toBeUndefined();
	});
});
