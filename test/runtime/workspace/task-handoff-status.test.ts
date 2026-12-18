import { describe, expect, it } from "vitest";

import type { RuntimeWorkspaceStateResponse } from "../../../src/core/api-contract";
import {
	buildHandoffTaskStatusSignature,
	resolveHandoffTaskStatus,
	resolveHandoffTaskStatuses,
} from "../../../src/workspace/task-handoff-status";

function state(overrides: {
	cards?: Record<string, "backlog" | "in_progress" | "review" | "trash">;
	sessions?: Record<string, "idle" | "running" | "awaiting_review" | "failed" | "interrupted">;
}): RuntimeWorkspaceStateResponse {
	const cards = overrides.cards ?? {};
	const sessions = overrides.sessions ?? {};
	return {
		workspaceId: "ws-target",
		workspacePath: "/projects/target",
		revision: 1,
		git: { currentBranch: "main", defaultBranch: "main", branches: ["main"] },
		board: {
			version: 1,
			columns: (["backlog", "in_progress", "review", "trash"] as const).map((columnId) => ({
				id: columnId,
				title: columnId,
				cards: Object.entries(cards)
					.filter(([, column]) => column === columnId)
					.map(([taskId]) => ({ id: taskId, title: taskId, prompt: taskId })),
			})),
			dependencies: [],
		},
		sessions: Object.fromEntries(
			Object.entries(sessions).map(([taskId, sessionState]) => [
				taskId,
				{ taskId, state: sessionState, updatedAt: 7 },
			]),
		),
	} as unknown as RuntimeWorkspaceStateResponse;
}

describe("task handoff status", () => {
	it("reads the card's column and its session state", () => {
		const status = resolveHandoffTaskStatus(
			state({ cards: { t1: "in_progress" }, sessions: { t1: "running" } }),
			"ws-target",
			"t1",
		);
		expect(status).toEqual({
			taskId: "t1",
			workspaceId: "ws-target",
			column: "in_progress",
			sessionState: "running",
			updatedAt: 7,
		});
	});

	it("reports Done only for the Done column", () => {
		expect(
			resolveHandoffTaskStatus(state({ cards: { t1: "review" }, sessions: { t1: "awaiting_review" } }), "w", "t1")
				.column,
		).toBe("review");
		expect(resolveHandoffTaskStatus(state({ cards: { t1: "trash" } }), "w", "t1").column).toBe("trash");
	});

	it("returns a null column for a task that is no longer on the board", () => {
		expect(resolveHandoffTaskStatus(state({}), "w", "gone")).toMatchObject({ column: null, sessionState: null });
	});

	it("collects one status per id, in order", () => {
		const statuses = resolveHandoffTaskStatuses(state({ cards: { a: "backlog", b: "trash" } }), "w", ["a", "b"]);
		expect(statuses.map((status) => status.column)).toEqual(["backlog", "trash"]);
	});

	it("changes the signature when a column or a session changes", () => {
		const first = resolveHandoffTaskStatuses(state({ cards: { a: "in_progress" } }), "w", ["a"]);
		const second = resolveHandoffTaskStatuses(state({ cards: { a: "trash" }, sessions: { a: "idle" } }), "w", ["a"]);
		expect(buildHandoffTaskStatusSignature(first)).not.toBe(buildHandoffTaskStatusSignature(second));
	});
});
