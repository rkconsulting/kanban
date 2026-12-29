import { describe, expect, it, vi } from "vitest";

import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import { buildShellCommandLine } from "../../../src/core/shell";
import { TerminalSessionManager } from "../../../src/terminal/session-manager";
import { TASK_SESSION_RESTART_NOTE } from "../../../src/terminal/session-summary-settlement";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "running",
		agentId: "claude",
		workspacePath: "/tmp/worktree",
		pid: 1234,
		startedAt: Date.now(),
		updatedAt: Date.now(),
		lastOutputAt: Date.now(),
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		...overrides,
	};
}

interface SeededEntry {
	summary: RuntimeTaskSessionSummary;
	active: {
		session: { stop: (options?: { interrupted?: boolean }) => void };
		workspaceTrustBuffer: string | null;
		workspaceTrustConfirmTimer: NodeJS.Timeout | null;
	};
	listeners: Map<number, unknown>;
	listenerIdCounter: number;
	shuttingDown: boolean;
	suppressAutoRestartOnExit: boolean;
}

/** Drops a live entry into the manager without spawning a PTY. */
function seedActiveEntry(
	manager: TerminalSessionManager,
	summaryOverrides: Partial<RuntimeTaskSessionSummary>,
	stop: (options?: { interrupted?: boolean }) => void,
): SeededEntry {
	const entry: SeededEntry = {
		summary: createSummary(summaryOverrides),
		active: {
			session: { stop },
			workspaceTrustBuffer: null,
			workspaceTrustConfirmTimer: null,
		},
		listeners: new Map(),
		listenerIdCounter: 1,
		shuttingDown: false,
		suppressAutoRestartOnExit: false,
	};
	(manager as unknown as { entries: Map<string, SeededEntry> }).entries.set(entry.summary.taskId, entry);
	return entry;
}

describe("TerminalSessionManager", () => {
	it("clears trust prompt state when transitioning to review", () => {
		const manager = new TerminalSessionManager();
		const entry = {
			summary: createSummary({ state: "running", reviewReason: null }),
			active: {
				workspaceTrustBuffer: "trust this folder",
				awaitingCodexPromptAfterEnter: true,
			},
			listenerIdCounter: 1,
			listeners: new Map(),
		};
		const applySessionEvent = (
			manager as unknown as {
				applySessionEvent: (sessionEntry: unknown, event: { type: "hook.to_review" }) => RuntimeTaskSessionSummary;
			}
		).applySessionEvent;
		const nextSummary = applySessionEvent(entry, { type: "hook.to_review" });
		expect(nextSummary.state).toBe("awaiting_review");
		expect(entry.active.workspaceTrustBuffer).toBe("");
	});

	it("builds shell kickoff command lines with quoted arguments", () => {
		const commandLine = buildShellCommandLine("cline", ["--auto-approve-all", "hello world"]);
		expect(commandLine).toContain("cline");
		expect(commandLine).toContain("--auto-approve-all");
		expect(commandLine).toContain("hello world");
	});

	it("stores hook activity metadata on sessions", () => {
		const manager = new TerminalSessionManager();
		manager.hydrateFromRecord({
			"task-1": createSummary({ state: "running" }),
		});

		const updated = manager.applyHookActivity("task-1", {
			source: "claude",
			activityText: "Using Read",
			toolName: "Read",
		});

		expect(updated?.latestHookActivity?.source).toBe("claude");
		expect(updated?.latestHookActivity?.activityText).toBe("Using Read");
		expect(updated?.latestHookActivity?.toolName).toBe("Read");
		expect(typeof updated?.lastHookAt).toBe("number");
	});

	it("resets stale running sessions without active processes", () => {
		const manager = new TerminalSessionManager();
		manager.hydrateFromRecord({
			"task-1": createSummary({ state: "running" }),
		});

		const recovered = manager.recoverStaleSession("task-1");

		expect(recovered?.state).toBe("idle");
		expect(recovered?.pid).toBeNull();
		expect(recovered?.agentId).toBe("claude");
		expect(recovered?.workspacePath).toBeNull();
		expect(recovered?.reviewReason).toBeNull();
	});

	it("settles live sessions for a restart without reporting them interrupted", () => {
		const manager = new TerminalSessionManager();
		const stop = vi.fn();
		seedActiveEntry(manager, { state: "running" }, stop);

		const settled = manager.settleSessionsForShutdown();

		expect(settled).toHaveLength(1);
		const summary = settled[0];
		expect(summary?.state).toBe("idle");
		expect(summary?.pid).toBeNull();
		expect(summary?.warningMessage).toBe(TASK_SESSION_RESTART_NOTE);
		// Stopped without the `interrupted` flag: a restart is not a deliberate stop.
		expect(stop).toHaveBeenCalledWith();
		expect(manager.getSummary("task-1")?.state).toBe("idle");
	});

	it("keeps a deliberate teardown interrupted", () => {
		const manager = new TerminalSessionManager();
		const stop = vi.fn();
		seedActiveEntry(manager, { state: "running" }, stop);

		manager.markInterruptedAndStopAll();

		expect(stop).toHaveBeenCalledWith({ interrupted: true });
	});

	it("tracks only the latest two turn checkpoints", () => {
		const manager = new TerminalSessionManager();
		manager.hydrateFromRecord({
			"task-1": createSummary({ state: "running" }),
		});

		manager.applyTurnCheckpoint("task-1", {
			turn: 1,
			ref: "refs/kanban/checkpoints/task-1/turn/1",
			commit: "1111111",
			createdAt: 1,
		});
		manager.applyTurnCheckpoint("task-1", {
			turn: 2,
			ref: "refs/kanban/checkpoints/task-1/turn/2",
			commit: "2222222",
			createdAt: 2,
		});

		const summary = manager.getSummary("task-1");
		expect(summary?.latestTurnCheckpoint?.turn).toBe(2);
		expect(summary?.previousTurnCheckpoint?.turn).toBe(1);
	});

	it("does not replay raw PTY history when attaching an output listener", () => {
		const manager = new TerminalSessionManager();
		const onOutput = vi.fn();
		const entry = {
			summary: createSummary({ taskId: "task-probe", state: "running" }),
			active: {
				session: {},
				terminalProtocolFilter: {
					pendingChunk: null,
					interceptOscColorQueries: true,
					suppressDeviceAttributeQueries: false,
				},
			},
			terminalStateMirror: null,
			listenerIdCounter: 1,
			listeners: new Map(),
		};
		(
			manager as unknown as {
				entries: Map<string, typeof entry>;
			}
		).entries.set("task-probe", entry);

		manager.attach("task-probe", {
			onOutput,
		});

		expect(onOutput).not.toHaveBeenCalled();
		expect(entry.active.terminalProtocolFilter.interceptOscColorQueries).toBe(false);
	});

	it("keeps the startup probe filter enabled when only a non-output listener attaches", () => {
		const manager = new TerminalSessionManager();
		const entry = {
			summary: createSummary({ taskId: "task-control-first", state: "running" }),
			active: {
				session: {
					write: vi.fn(),
				},
				terminalProtocolFilter: {
					pendingChunk: null,
					interceptOscColorQueries: true,
					suppressDeviceAttributeQueries: false,
				},
			},
			terminalStateMirror: null,
			listenerIdCounter: 1,
			listeners: new Map(),
		};
		(
			manager as unknown as {
				entries: Map<string, typeof entry>;
			}
		).entries.set("task-control-first", entry);

		manager.attach("task-control-first", {
			onState: vi.fn(),
			onExit: vi.fn(),
		});

		expect(entry.active.terminalProtocolFilter.interceptOscColorQueries).toBe(true);
		expect(entry.active.terminalProtocolFilter.pendingChunk).toBeNull();
	});

	it("forwards pixel dimensions through resize when provided", () => {
		const manager = new TerminalSessionManager();
		const resizeSpy = vi.fn();
		const resizeMirrorSpy = vi.fn();
		const entry = {
			summary: createSummary({ taskId: "task-resize", state: "running" }),
			active: {
				session: {
					resize: resizeSpy,
				},
				cols: 80,
				rows: 24,
			},
			terminalStateMirror: {
				resize: resizeMirrorSpy,
			},
			listenerIdCounter: 1,
			listeners: new Map(),
		};
		(
			manager as unknown as {
				entries: Map<string, typeof entry>;
			}
		).entries.set("task-resize", entry);

		const resized = manager.resize("task-resize", 100, 30, 1200, 720);
		expect(resized).toBe(true);
		expect(resizeSpy).toHaveBeenCalledWith(100, 30, 1200, 720);
		expect(resizeMirrorSpy).toHaveBeenCalledWith(100, 30);
	});

	it("returns the latest terminal restore snapshot when available", async () => {
		const manager = new TerminalSessionManager();
		const getSnapshotSpy = vi.fn(async () => ({
			snapshot: "serialized terminal",
			cols: 120,
			rows: 40,
		}));
		const entry = {
			summary: createSummary({ taskId: "task-restore", state: "running" }),
			active: null,
			terminalStateMirror: {
				getSnapshot: getSnapshotSpy,
			},
			listenerIdCounter: 1,
			listeners: new Map(),
		};
		(
			manager as unknown as {
				entries: Map<string, typeof entry>;
			}
		).entries.set("task-restore", entry);

		const snapshot = await manager.getRestoreSnapshot("task-restore");

		expect(snapshot).toEqual({
			snapshot: "serialized terminal",
			cols: 120,
			rows: 40,
		});
		expect(getSnapshotSpy).toHaveBeenCalledTimes(1);
	});
});

describe("TerminalSessionManager persisted spend reconciliation", () => {
	it("raises a hydrated Cline summary to the SDK's persisted total and emits it", () => {
		const manager = new TerminalSessionManager();
		manager.hydrateFromRecord({
			"task-1": createSummary({
				taskId: "task-1",
				agentId: "cline",
				state: "idle",
				usage: {
					inputTokens: 6_115_010,
					outputTokens: 60_012,
					cacheReadTokens: 5_628_416,
					cacheWriteTokens: 0,
					totalCostUsd: 0.189611488,
				},
			}),
		});
		const emitted: RuntimeTaskSessionSummary[] = [];
		manager.onSummary((summary) => emitted.push(summary));

		const reconciled = manager.reconcileTaskSpendFromPersistedTotal("task-1", 1.487633128);

		expect(reconciled?.carriedCostUsd).toBeCloseTo(1.29802164, 6);
		expect(reconciled?.usage?.totalCostUsd).toBe(0.189611488);
		expect(reconciled?.state).toBe("idle");
		expect(emitted).toHaveLength(1);
		// The summary moved on, so a browser holding the older copy has to take this one.
		expect(emitted[0]?.updatedAt).toBeGreaterThan(1);
	});

	it("is a no-op when the summary already accounts for the persisted total", () => {
		const manager = new TerminalSessionManager();
		manager.hydrateFromRecord({
			"task-1": createSummary({
				taskId: "task-1",
				agentId: "cline",
				usage: {
					inputTokens: 1,
					outputTokens: 1,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
					totalCostUsd: 2,
				},
			}),
		});
		const onSummary = vi.fn();
		manager.onSummary(onSummary);

		const reconciled = manager.reconcileTaskSpendFromPersistedTotal("task-1", 1.5);

		expect(reconciled?.usage?.totalCostUsd).toBe(2);
		expect(onSummary).not.toHaveBeenCalled();
	});

	it("ignores a task it holds nothing for", () => {
		const manager = new TerminalSessionManager();

		expect(manager.reconcileTaskSpendFromPersistedTotal("task-missing", 1.5)).toBeNull();
	});
});
