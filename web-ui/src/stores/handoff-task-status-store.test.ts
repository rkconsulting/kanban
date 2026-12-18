import { beforeEach, describe, expect, it } from "vitest";

import {
	getHandoffTaskStatus,
	ingestHandoffTaskStatuses,
	resetHandoffTaskStatusStore,
} from "./handoff-task-status-store";

const ENTRY = {
	taskId: "t1",
	workspaceId: "ws-target",
	column: "in_progress" as const,
	sessionState: "running" as const,
	updatedAt: 1,
};

describe("handoff task status store", () => {
	beforeEach(() => {
		resetHandoffTaskStatusStore();
	});

	it("keeps the newest entry per task", () => {
		ingestHandoffTaskStatuses([ENTRY]);
		ingestHandoffTaskStatuses([{ ...ENTRY, column: "trash", sessionState: "idle", updatedAt: 2 }]);
		expect(getHandoffTaskStatus("t1")).toMatchObject({ column: "trash", sessionState: "idle" });
	});

	it("returns null for a task it has not seen", () => {
		expect(getHandoffTaskStatus("unknown")).toBeNull();
	});

	it("merges a frame instead of replacing the map", () => {
		ingestHandoffTaskStatuses([ENTRY]);
		ingestHandoffTaskStatuses([{ ...ENTRY, taskId: "t2" }]);
		expect(getHandoffTaskStatus("t1")).not.toBeNull();
		expect(getHandoffTaskStatus("t2")).not.toBeNull();
	});
});
