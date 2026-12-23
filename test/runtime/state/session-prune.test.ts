import { afterEach, describe, expect, it } from "vitest";

import type { RuntimeBoardColumnId, RuntimeBoardData, RuntimeTaskSessionSummary } from "../../../src/core/api-contract";
import {
	DEFAULT_SESSION_PRUNE_RETENTION_MS,
	isPrunableSessionSummary,
	pruneDeadSessionSummaries,
	resolveSessionPruneRetentionMs,
} from "../../../src/state/session-prune";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = 1_700_000_000_000;

function createBoard(taskIdsByColumn: Partial<Record<RuntimeBoardColumnId, string[]>>): RuntimeBoardData {
	const columns: RuntimeBoardData["columns"] = (
		["backlog", "in_progress", "review", "trash"] as RuntimeBoardColumnId[]
	).map((id) => ({
		id,
		title: id,
		cards: (taskIdsByColumn[id] ?? []).map((taskId) => ({
			id: taskId,
			title: taskId,
			prompt: taskId,
			startInPlanMode: false,
			baseRef: "main",
			createdAt: NOW,
			updatedAt: NOW,
		})),
	}));
	return { columns, dependencies: [] };
}

function createSummary(taskId: string, overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId,
		state: "interrupted",
		agentId: "cline",
		workspacePath: "/repo",
		pid: null,
		startedAt: null,
		updatedAt: NOW - 60 * DAY_MS,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: 0,
		lastHookAt: null,
		latestHookActivity: null,
		...overrides,
	};
}

describe("session prune", () => {
	afterEach(() => {
		delete process.env.KANBAN_SESSION_PRUNE_RETENTION_DAYS;
	});

	it("removes a settled entry whose card is gone once the retention window has passed", () => {
		const board = createBoard({ trash: ["kept"] });
		const sessions = {
			kept: createSummary("kept", { state: "awaiting_review" }),
			dead: createSummary("dead"),
		};
		const result = pruneDeadSessionSummaries(sessions, board, { now: NOW });
		expect(result.prunedTaskIds).toEqual(["dead"]);
		expect(Object.keys(result.sessions)).toEqual(["kept"]);
		expect(result.sessions.kept).toBe(sessions.kept);
	});

	it("never touches a live entry even when its card is gone", () => {
		const board = createBoard({});
		const sessions = {
			running: createSummary("running", { state: "running" }),
			reviewing: createSummary("reviewing", { state: "idle" }),
			failed: createSummary("failed", { state: "failed" }),
		};
		const result = pruneDeadSessionSummaries(sessions, board, { now: NOW });
		expect(result.prunedTaskIds).toEqual([]);
		expect(result.sessions).toBe(sessions);
	});

	it("never touches an entry whose card still exists, including one in Done", () => {
		const board = createBoard({ trash: ["done-card"], review: ["review-card"] });
		const sessions = {
			"done-card": createSummary("done-card"),
			"review-card": createSummary("review-card", { state: "awaiting_review" }),
		};
		const result = pruneDeadSessionSummaries(sessions, board, { now: NOW });
		expect(result.prunedTaskIds).toEqual([]);
		expect(result.sessions).toBe(sessions);
	});

	it("never touches an entry whose guard question is still waiting for an answer", () => {
		const board = createBoard({});
		const sessions = {
			guarded: createSummary("guarded", {
				pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 4.2, at: NOW - 60 * DAY_MS },
			}),
		};
		const result = pruneDeadSessionSummaries(sessions, board, { now: NOW });
		expect(result.prunedTaskIds).toEqual([]);
	});

	it("keeps a dead entry that is still inside the window", () => {
		const board = createBoard({});
		const sessions = { recent: createSummary("recent", { updatedAt: NOW - DAY_MS }) };
		expect(isPrunableSessionSummary(sessions.recent, new Set(), { now: NOW })).toBe(false);
		expect(pruneDeadSessionSummaries(sessions, board, { now: NOW }).prunedTaskIds).toEqual([]);
	});

	it("honours a custom retention window", () => {
		const threeDaysOld = createSummary("old", { updatedAt: NOW - 3 * DAY_MS });
		expect(isPrunableSessionSummary(threeDaysOld, new Set(), { now: NOW, retentionMs: 2 * DAY_MS })).toBe(true);
		expect(isPrunableSessionSummary(threeDaysOld, new Set(), { now: NOW, retentionMs: 7 * DAY_MS })).toBe(false);
	});

	it("defaults to thirty days and ignores an unusable env override", () => {
		expect(DEFAULT_SESSION_PRUNE_RETENTION_MS).toBe(14 * DAY_MS);
		expect(resolveSessionPruneRetentionMs()).toBe(14 * DAY_MS);

		process.env.KANBAN_SESSION_PRUNE_RETENTION_DAYS = "2";
		expect(resolveSessionPruneRetentionMs()).toBe(2 * DAY_MS);

		process.env.KANBAN_SESSION_PRUNE_RETENTION_DAYS = "not-a-number";
		expect(resolveSessionPruneRetentionMs()).toBe(14 * DAY_MS);

		process.env.KANBAN_SESSION_PRUNE_RETENTION_DAYS = "-5";
		expect(resolveSessionPruneRetentionMs()).toBe(14 * DAY_MS);
	});
});
