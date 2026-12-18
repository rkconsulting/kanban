import { describe, expect, it } from "vitest";

import type { HandoffTaskStatusEntry } from "@/stores/handoff-task-status-store";
import {
	describeTaskHandoffPhase,
	readTaskHandoffOutcome,
	resolveTaskHandoffPhase,
	type TaskHandoffRow,
} from "./task-handoff-widget-utils";

function row(overrides: Partial<TaskHandoffRow> = {}): TaskHandoffRow {
	return {
		taskId: "t1",
		projectId: "ws-target",
		projectName: "target",
		title: "Add retries",
		url: "http://host:1/ws-target?task=t1",
		autoStart: true,
		started: true,
		startError: null,
		linkBackError: null,
		...overrides,
	};
}

function status(overrides: Partial<HandoffTaskStatusEntry> = {}): HandoffTaskStatusEntry {
	return {
		taskId: "t1",
		workspaceId: "ws-target",
		column: "in_progress",
		sessionState: "running",
		updatedAt: 1,
		...overrides,
	};
}

describe("readTaskHandoffOutcome", () => {
	it("parses the tasks and their links", () => {
		const outcome = readTaskHandoffOutcome(
			JSON.stringify({
				ok: true,
				originTaskId: "origin-1",
				autoStart: true,
				autoStartSource: "project",
				tasks: [
					{
						taskId: "t1",
						projectId: "ws-target",
						projectName: "target",
						title: "Add retries",
						url: "http://host:1/ws-target?task=t1",
						autoStart: true,
						started: true,
					},
				],
			}),
			null,
		);
		expect(outcome).toMatchObject({ ok: true, originTaskId: "origin-1", autoStart: true });
		expect(outcome?.tasks).toHaveLength(1);
		expect(outcome?.tasks[0]?.title).toBe("Add retries");
	});

	it("returns null while the call is still running", () => {
		expect(readTaskHandoffOutcome(null, null)).toBeNull();
	});

	it("keeps a failure message even without a payload", () => {
		expect(readTaskHandoffOutcome(null, "brief refused")).toMatchObject({ ok: false, error: "brief refused" });
	});
});

describe("resolveTaskHandoffPhase", () => {
	it("is a spinner state while the agent works", () => {
		expect(resolveTaskHandoffPhase(row(), status({ column: "in_progress", sessionState: "running" }))).toBe(
			"running",
		);
		expect(resolveTaskHandoffPhase(row(), null)).toBe("starting");
	});

	it("treats review as waiting, never as done", () => {
		expect(resolveTaskHandoffPhase(row(), status({ column: "review", sessionState: "awaiting_review" }))).toBe(
			"waiting",
		);
	});

	it("is done only when the card reached the Done column", () => {
		expect(resolveTaskHandoffPhase(row(), status({ column: "trash", sessionState: "idle" }))).toBe("done");
	});

	it("reports a failed session and a failed start", () => {
		expect(resolveTaskHandoffPhase(row(), status({ sessionState: "failed" }))).toBe("failed");
		expect(
			resolveTaskHandoffPhase(row({ started: false, startError: "no agent" }), status({ sessionState: "idle" })),
		).toBe("failed");
	});

	it("is queued when auto-start is off", () => {
		expect(resolveTaskHandoffPhase(row({ autoStart: false, started: false }), null)).toBe("queued");
	});

	it("labels the phases the widget shows", () => {
		expect(describeTaskHandoffPhase("done")).toEqual({ label: "Done", tone: "ok" });
		expect(describeTaskHandoffPhase("waiting")).toEqual({ label: "In review", tone: "warn" });
		expect(describeTaskHandoffPhase("queued")).toEqual({ label: "Not started", tone: "muted" });
	});
});
