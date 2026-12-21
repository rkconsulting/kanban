import { describe, expect, it } from "vitest";

import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import { createHomeAgentSessionId } from "../../../src/core/home-agent-session";
import { isRunningTaskSession } from "../../../src/core/running-task-session";
import {
	getDetailTerminalTaskId,
	HOME_TERMINAL_TASK_ID,
	isShellSessionTaskId,
} from "../../../src/terminal/shell-session-task-id";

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

describe("isRunningTaskSession", () => {
	it("counts a task whose agent turn is in flight", () => {
		expect(isRunningTaskSession("task-a", session("task-a", "running"))).toBe(true);
	});

	it("does not count a turn the user is waiting on", () => {
		// `awaiting_review` is the resting state of a finished turn — the state the user answers.
		expect(isRunningTaskSession("task-a", session("task-a", "awaiting_review"))).toBe(false);
		expect(isRunningTaskSession("task-a", session("task-a", "idle"))).toBe(false);
		expect(isRunningTaskSession("task-a", session("task-a", "failed"))).toBe(false);
		expect(isRunningTaskSession("task-a", session("task-a", "interrupted"))).toBe(false);
	});

	it("ignores the home agent chat", () => {
		const homeAgentTaskId = createHomeAgentSessionId("workspace-1", "cline");
		expect(isRunningTaskSession(homeAgentTaskId, session(homeAgentTaskId, "running"))).toBe(false);
	});

	it("ignores the shell terminals, which report running for their whole life", () => {
		for (const shellTaskId of [HOME_TERMINAL_TASK_ID, getDetailTerminalTaskId("task-a")]) {
			expect(isShellSessionTaskId(shellTaskId)).toBe(true);
			expect(isRunningTaskSession(shellTaskId, session(shellTaskId, "running"))).toBe(false);
		}
	});
});
