import { describe, expect, it } from "vitest";

import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import {
	settleRestartedSessionRecord,
	settleRestartedSessionSummary,
	TASK_SESSION_RESTART_NOTE,
} from "../../../src/terminal/session-summary-settlement";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "running",
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: 1234,
		startedAt: 1_000,
		updatedAt: 2_000,
		lastOutputAt: 1_900,
		reviewReason: null,
		exitCode: null,
		lastHookAt: 1_800,
		latestHookActivity: null,
		autoContinueCount: 2,
		reportedGitStatus: "uncommitted",
		reportedKanbanStatus: "partial",
		...overrides,
	};
}

describe("session summary settlement", () => {
	it("settles a running turn to idle and says it was cut short", () => {
		const summary = createSummary();
		const settled = settleRestartedSessionSummary(summary, 9_000);

		expect(settled).not.toBe(summary);
		expect(settled.state).toBe("idle");
		expect(settled.pid).toBeNull();
		expect(settled.startedAt).toBeNull();
		expect(settled.reviewReason).toBeNull();
		expect(settled.warningMessage).toBe(TASK_SESSION_RESTART_NOTE);
		expect(settled.updatedAt).toBe(9_000);
	});

	it("keeps everything the summary accumulated", () => {
		const settled = settleRestartedSessionSummary(createSummary(), 9_000);

		expect(settled.agentId).toBe("cline");
		expect(settled.workspacePath).toBe("/tmp/worktree");
		expect(settled.autoContinueCount).toBe(2);
		expect(settled.reportedGitStatus).toBe("uncommitted");
		expect(settled.reportedKanbanStatus).toBe("partial");
		expect(settled.lastHookAt).toBe(1_800);
	});

	it("keeps an awaiting-review turn in review and only clears its pid", () => {
		const settled = settleRestartedSessionSummary(
			createSummary({ state: "awaiting_review", reviewReason: "hook" }),
			9_000,
		);

		expect(settled.state).toBe("awaiting_review");
		expect(settled.reviewReason).toBe("hook");
		expect(settled.pid).toBeNull();
		// A finished turn was not cut short, so it carries no restart note.
		expect(settled.warningMessage).toBeUndefined();
	});

	it("never rewrites a summary that was not live", () => {
		for (const state of ["idle", "failed", "interrupted"] as const) {
			const summary = createSummary({ state, pid: null });
			expect(settleRestartedSessionSummary(summary, 9_000)).toBe(summary);
		}
	});

	it("reports a record as changed only when something was actually settled", () => {
		const settledOnly = {
			"task-1": createSummary({ taskId: "task-1", state: "idle", pid: null }),
			"task-2": createSummary({ taskId: "task-2", state: "awaiting_review", pid: null }),
		};
		expect(settleRestartedSessionRecord(settledOnly, 9_000).changed).toBe(false);
		expect(settleRestartedSessionRecord(settledOnly, 9_000).sessions).toBe(settledOnly);

		const mixed = {
			...settledOnly,
			"task-3": createSummary({ taskId: "task-3", state: "running" }),
		};
		const settled = settleRestartedSessionRecord(mixed, 9_000);
		expect(settled.changed).toBe(true);
		expect(settled.sessions["task-3"]?.state).toBe("idle");
		// Untouched entries keep their identity so a caller can diff by reference.
		expect(settled.sessions["task-1"]).toBe(mixed["task-1"]);
		expect(settled.sessions["task-2"]).toBe(mixed["task-2"]);
	});
});
