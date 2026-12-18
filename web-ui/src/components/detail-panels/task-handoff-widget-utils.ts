// Parsing and state resolution for the handoff widget.
//
// The widget is handed the tool message it already has, so everything here turns that text (plus
// the live status store) into the rows it renders. Keeping it pure makes the state table testable
// without mounting a transcript.
import { readJsonRecord } from "@/components/detail-panels/task-land-widget-utils";
import type { HandoffTaskStatusEntry } from "@/stores/handoff-task-status-store";

export type TaskHandoffPhase = "queued" | "starting" | "running" | "waiting" | "done" | "failed";

export interface TaskHandoffRow {
	taskId: string;
	projectId: string;
	projectName: string;
	title: string;
	url: string;
	autoStart: boolean;
	started: boolean;
	startError: string | null;
	linkBackError: string | null;
}

export interface TaskHandoffOutcome {
	ok: boolean;
	originTaskId: string | null;
	autoStart: boolean;
	autoStartSource: "project" | "override" | null;
	tasks: TaskHandoffRow[];
	error: string | null;
}

function readString(record: Record<string, unknown>, key: string): string | null {
	const value = record[key];
	return typeof value === "string" && value.trim().length > 0 ? value : null;
}

function readRow(record: Record<string, unknown>): TaskHandoffRow | null {
	const taskId = readString(record, "taskId");
	const url = readString(record, "url");
	if (!taskId || !url) {
		return null;
	}
	return {
		taskId,
		projectId: readString(record, "projectId") ?? "",
		projectName: readString(record, "projectName") ?? "",
		title: readString(record, "title") ?? taskId,
		url,
		autoStart: record.autoStart === true,
		started: record.started === true,
		startError: readString(record, "startError"),
		linkBackError: readString(record, "linkBackError"),
	};
}

/** The tool's JSON payload, or a failure shell when it is not readable (still running). */
export function readTaskHandoffOutcome(
	output: string | null | undefined,
	error: string | null | undefined,
): TaskHandoffOutcome | null {
	const record = readJsonRecord(output);
	if (!record) {
		if (error) {
			return {
				ok: false,
				originTaskId: null,
				autoStart: false,
				autoStartSource: null,
				tasks: [],
				error,
			};
		}
		return null;
	}
	const rows = Array.isArray(record.tasks)
		? record.tasks
				.filter((entry): entry is Record<string, unknown> => Boolean(entry) && typeof entry === "object")
				.map(readRow)
				.filter((row): row is TaskHandoffRow => row !== null)
		: [];
	return {
		ok: record.ok === true,
		originTaskId: readString(record, "originTaskId"),
		autoStart: record.autoStart === true,
		autoStartSource:
			record.autoStartSource === "project" || record.autoStartSource === "override" ? record.autoStartSource : null,
		tasks: rows,
		error: readString(record, "error") ?? error ?? null,
	};
}

/**
 * One state per row, from the tool result and the live status.
 *
 * `done` is the Done column only: a card waiting for review is the user's turn, not a finished
 * follow-up, and calling it done would hide the step that actually needs a human.
 */
export function resolveTaskHandoffPhase(row: TaskHandoffRow, status: HandoffTaskStatusEntry | null): TaskHandoffPhase {
	if (status?.column === "trash") {
		return "done";
	}
	if (status?.sessionState === "failed" || status?.sessionState === "interrupted") {
		return "failed";
	}
	if (status?.sessionState === "awaiting_review" || status?.column === "review") {
		return "waiting";
	}
	if (status?.sessionState === "running") {
		return "running";
	}
	if (row.startError) {
		return "failed";
	}
	if (!status || status.sessionState === null) {
		// Auto-started but not yet observed: the worktree and the session are being built.
		return row.started ? "starting" : "queued";
	}
	if (status.column === "in_progress") {
		// The card is in progress but its session is not running: the agent stopped and the
		// follow-up needs the user, which is what "In review" means on the board too.
		return "waiting";
	}
	return row.started ? "starting" : "queued";
}

export function describeTaskHandoffPhase(phase: TaskHandoffPhase): {
	label: string;
	tone: "muted" | "active" | "ok" | "warn";
} {
	if (phase === "done") {
		return { label: "Done", tone: "ok" };
	}
	if (phase === "failed") {
		return { label: "Failed", tone: "warn" };
	}
	if (phase === "waiting") {
		return { label: "In review", tone: "warn" };
	}
	if (phase === "running") {
		return { label: "Running", tone: "active" };
	}
	if (phase === "starting") {
		return { label: "Starting", tone: "active" };
	}
	return { label: "Not started", tone: "muted" };
}
