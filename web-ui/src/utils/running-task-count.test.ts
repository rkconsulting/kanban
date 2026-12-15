import { createHomeAgentSessionId } from "@runtime-home-agent-session";
import { describe, expect, it } from "vitest";

import { createIdleTaskSession } from "@/hooks/app-utils";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { getDetailTerminalTaskId, HOME_TERMINAL_TASK_ID } from "@/terminal/shell-session-task-id";
import { countRunningTaskSessions } from "@/utils/running-task-count";

function sessionWithState(taskId: string, state: RuntimeTaskSessionSummary["state"]): RuntimeTaskSessionSummary {
	return { ...createIdleTaskSession(taskId), state };
}

describe("countRunningTaskSessions", () => {
	it("counts only tasks whose agent turn is in flight", () => {
		const sessions = {
			"task-a": sessionWithState("task-a", "running"),
			"task-b": sessionWithState("task-b", "running"),
			"task-c": sessionWithState("task-c", "awaiting_review"),
			"task-d": sessionWithState("task-d", "idle"),
			"task-e": sessionWithState("task-e", "failed"),
		};

		expect(countRunningTaskSessions(sessions)).toBe(2);
	});

	it("is zero when every task is waiting for the user", () => {
		const sessions = {
			"task-a": sessionWithState("task-a", "awaiting_review"),
			"task-b": sessionWithState("task-b", "idle"),
		};

		expect(countRunningTaskSessions(sessions)).toBe(0);
	});

	it("ignores the home agent chat and the shell terminals", () => {
		// Both live in the same summary map and both stay `running` without a task being worked:
		// a shell reports `running` for its whole life, so counting it would never clear.
		const sessions = {
			"task-a": sessionWithState("task-a", "running"),
			[HOME_TERMINAL_TASK_ID]: sessionWithState(HOME_TERMINAL_TASK_ID, "running"),
			[getDetailTerminalTaskId("task-a")]: sessionWithState(getDetailTerminalTaskId("task-a"), "running"),
			[createHomeAgentSessionId("workspace-1", "cline")]: sessionWithState(
				createHomeAgentSessionId("workspace-1", "cline"),
				"running",
			),
		};

		expect(countRunningTaskSessions(sessions)).toBe(1);
	});

	it("counts nothing for an empty session map", () => {
		expect(countRunningTaskSessions({})).toBe(0);
	});
});
