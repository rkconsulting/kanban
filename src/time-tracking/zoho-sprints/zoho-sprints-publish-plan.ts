// What a publish would do — decided without touching the network.
//
// Every rule that matters lives here so it can be tested and mutation-checked without a Zoho
// account: which number gets logged, what happens to a previous publish, and every reason to refuse
// instead of guessing. The orchestration next door only performs the plan.
//
// The awkward part is idempotency. Zoho's "add item log hours" answers `{"status":"success"}` with no
// id, so a re-publish cannot address what it created last time. Entries are therefore tagged with a
// marker in their note and found again by reading the timesheet back; when that read cannot prove
// which entries are ours, the plan refuses rather than risk logging the same billable hours twice.
import type { RuntimeTaskTimeReport, ZohoPublishOutcome, ZohoSprintsMapping } from "../../core/api-contract";
import type { ZohoLogEntry } from "./zoho-sprints-records";

/** Zoho's note field: long enough for a report, short enough not to be silently cut in half. */
export const MAX_ZOHO_NOTE_LENGTH = 2_000;

export function zohoPublishMarker(taskId: string): string {
	return `[kanban:${taskId}]`;
}

/**
 * `1h`, `1.5h`, `0.25h`. The API doc only ever shows a whole hour; two decimals is the smallest
 * figure a half-hour billing rule produces, and the exact string is echoed in the publish response
 * so a wrong format is one glance away instead of a mystery.
 */
export function formatZohoDuration(hours: number): string | null {
	if (!Number.isFinite(hours) || hours <= 0) {
		return null;
	}
	const rounded = Math.round(hours * 100) / 100;
	return rounded > 0 ? `${rounded}h` : null;
}

/** ISO with the machine's offset — `2026-12-23T00:00:00+01:00`, the shape the doc's example uses. */
export function formatZohoDate(at: number): string {
	const date = new Date(at);
	const pad = (value: number) => String(value).padStart(2, "0");
	const offsetMinutes = -date.getTimezoneOffset();
	const sign = offsetMinutes >= 0 ? "+" : "-";
	const absolute = Math.abs(offsetMinutes);
	const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
	const time = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
	return `${day}T${time}${sign}${pad(Math.floor(absolute / 60))}:${pad(absolute % 60)}`;
}

export function buildZohoNote(marker: string, markdown: string): string {
	const body = markdown.trim();
	const note = body.length > 0 ? `${marker}\n${body}` : marker;
	return note.length > MAX_ZOHO_NOTE_LENGTH ? `${note.slice(0, MAX_ZOHO_NOTE_LENGTH - 1)}…` : note;
}

/** Entries this task wrote: same item, and the marker in the note. */
export function findOwnZohoLogs(entries: readonly ZohoLogEntry[], itemId: string, marker: string): ZohoLogEntry[] {
	return entries.filter((entry) => entry.itemId === itemId && (entry.notes ?? "").includes(marker));
}

export interface ZohoPublishPlanInput {
	report: RuntimeTaskTimeReport | null;
	mapping: ZohoSprintsMapping;
	/** The Sprints user the hours are attributed to. */
	userId: string | null;
	billable: boolean;
	marker: string;
	existingLogs: readonly ZohoLogEntry[];
	/** True when a receipt says this task's hours were already logged against this item. */
	alreadyPublished: boolean;
	dryRun: boolean;
	now: number;
}

export interface ZohoPublishPlan {
	outcome: ZohoPublishOutcome;
	hours: number | null;
	durationLabel: string | null;
	notes: string | null;
	date: string | null;
	userId: string | null;
	billable: boolean;
	/** Entries to remove first — a re-publish replaces, it never adds a second time. */
	deleteLogIds: string[];
	shouldAdd: boolean;
	error: string | null;
}

const EMPTY_PLAN: Omit<ZohoPublishPlan, "outcome" | "error"> = {
	hours: null,
	durationLabel: null,
	notes: null,
	date: null,
	userId: null,
	billable: false,
	deleteLogIds: [],
	shouldAdd: false,
};

function refuse(outcome: ZohoPublishOutcome, error: string): ZohoPublishPlan {
	return { ...EMPTY_PLAN, outcome, error };
}

export function planZohoTimePublish(input: ZohoPublishPlanInput): ZohoPublishPlan {
	const { report, mapping, marker, userId } = input;
	if (!report) {
		return refuse("not_finalized", "Finalize this task's time first — there is no report to publish.");
	}
	if (!mapping.projectId) {
		return refuse("no_mapping", "Map this project to a Zoho Sprints project first.");
	}
	if (!mapping.itemId || !mapping.sprintId) {
		return refuse("no_mapping", "Choose the Zoho Sprints item this task's hours belong to.");
	}
	if (!userId) {
		return refuse("no_mapping", "Choose the Zoho Sprints user these hours are logged as.");
	}
	if (report.totalHours === null) {
		return refuse("not_finalized", "This report has no stored total — finalize the task's time again.");
	}
	const hours = report.totalHours;
	const durationLabel = formatZohoDuration(hours);
	if (!durationLabel) {
		return refuse("nothing_to_log", "The report's total is zero, so there is nothing to log.");
	}

	const plan: ZohoPublishPlan = {
		outcome: "published",
		hours,
		durationLabel,
		notes: buildZohoNote(marker, report.markdown),
		date: formatZohoDate(input.now),
		userId,
		billable: input.billable,
		deleteLogIds: findOwnZohoLogs(input.existingLogs, mapping.itemId, marker).map((entry) => entry.logId),
		shouldAdd: true,
		error: null,
	};

	if (input.dryRun) {
		return { ...plan, outcome: "preview" };
	}
	if (plan.deleteLogIds.length > 0) {
		return { ...plan, outcome: "replaced" };
	}
	// No marker found, but a receipt says this task already logged hours against this item: the page
	// we read does not show it (older than the pages fetched, or notes stripped). Logging again would
	// double-bill the same work, so resolving it is the user's call.
	const twins = input.alreadyPublished
		? input.existingLogs.filter(
				(entry) =>
					entry.itemId === mapping.itemId &&
					entry.durationMs !== null &&
					Math.abs(entry.durationMs - hours * 3_600_000) < 60_000,
			)
		: [];
	if (twins.length > 0) {
		return refuse(
			"ambiguous_existing",
			"Zoho already holds an entry for this item with the same duration, but it carries no Kanban marker. Check the timesheet in Zoho before publishing again.",
		);
	}
	return plan;
}
