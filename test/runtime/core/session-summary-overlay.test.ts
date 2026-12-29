import { describe, expect, it, vi } from "vitest";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import { type LiveSessionSummarySource, overlayLiveSessionSummaries } from "../../../src/core/session-summary-overlay";

function createSummary(taskId: string, overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId,
		state: "awaiting_review",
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

function createSource(
	summaries: RuntimeTaskSessionSummary[],
	liveTaskIds: string[] = [],
): LiveSessionSummarySource & { listSummaries: ReturnType<typeof vi.fn> } {
	return {
		listSummaries: vi.fn(() => summaries),
		isTaskSessionLive: (taskId: string) => liveTaskIds.includes(taskId),
	};
}

describe("overlayLiveSessionSummaries", () => {
	it("does not let a startup-hydrated entry overwrite a newer summary", () => {
		// The terminal manager hydrates *every* task from sessions.json at startup, Cline tasks
		// included, so a blind overlay wrote the startup copy back over what a session had reported
		// since — the reset that cost a card $1.30 of its spend.
		const target = { "task-1": createSummary("task-1", { updatedAt: 200 }) };
		const source = createSource([createSummary("task-1", { updatedAt: 100 })]);

		expect(overlayLiveSessionSummaries(target, source)).toBe(false);
		expect(target["task-1"]?.updatedAt).toBe(200);
	});

	it("lets a newer hydrated entry win, so a file written after startup still applies", () => {
		const target = { "task-1": createSummary("task-1", { updatedAt: 100 }) };
		const source = createSource([createSummary("task-1", { updatedAt: 200 })]);

		expect(overlayLiveSessionSummaries(target, source)).toBe(true);
		expect(target["task-1"]?.updatedAt).toBe(200);
	});

	it("always lets a session the manager is running win, whatever the timestamps say", () => {
		const target = { "task-1": createSummary("task-1", { updatedAt: 9_000, state: "idle" }) };
		const source = createSource([createSummary("task-1", { updatedAt: 1_000, state: "running" })], ["task-1"]);

		expect(overlayLiveSessionSummaries(target, source)).toBe(true);
		expect(target["task-1"]?.state).toBe("running");
	});

	it("adds a task the payload does not know about yet", () => {
		const target: Record<string, RuntimeTaskSessionSummary> = {};
		const source = createSource([createSummary("task-1")]);

		expect(overlayLiveSessionSummaries(target, source)).toBe(true);
		expect(target["task-1"]?.taskId).toBe("task-1");
	});
});
