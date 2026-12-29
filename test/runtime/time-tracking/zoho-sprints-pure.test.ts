import { describe, expect, it } from "vitest";

import type { RuntimeTaskTimeReport, ZohoSprintsMapping } from "../../../src/core/api-contract";
import { decodeZohoPositional, readZohoField } from "../../../src/time-tracking/zoho-sprints/zoho-sprints-decode";
import { resolveZohoApiConsoleUrl, resolveZohoHosts } from "../../../src/time-tracking/zoho-sprints/zoho-sprints-host";
import {
	buildZohoNote,
	findOwnZohoLogs,
	formatZohoDate,
	formatZohoDuration,
	MAX_ZOHO_NOTE_LENGTH,
	planZohoTimePublish,
	zohoPublishMarker,
} from "../../../src/time-tracking/zoho-sprints/zoho-sprints-publish-plan";
import { readZohoLogEntries, readZohoOptions } from "../../../src/time-tracking/zoho-sprints/zoho-sprints-records";
import { zohoRows } from "./zoho-sprints-harness";

const MAPPING: ZohoSprintsMapping = {
	projectId: "p-1",
	projectName: "Portal",
	itemId: "i-1",
	itemName: "Fix refund",
	itemNo: "12",
	sprintId: "s-1",
};

function report(totalHours: number | null = 1.5): RuntimeTaskTimeReport {
	return {
		id: "r1",
		generatedAt: 1000,
		language: "en",
		source: "agent",
		markdown: "Task: Fix refund\nProblem: broken",
		totalHours,
		editedAt: null,
		trackedMs: 5_400_000,
	};
}

const basePlan = {
	report: report(),
	mapping: MAPPING,
	userId: "u-1",
	billable: false,
	marker: zohoPublishMarker("task-a"),
	existingLogs: [],
	alreadyPublished: false,
	dryRun: false,
	now: Date.UTC(2026, 11, 23, 10, 0, 0),
};

describe("zoho hosts", () => {
	it("derives both hosts from the data centre, including the compound ones", () => {
		expect(resolveZohoHosts("eu")).toEqual({
			accountsBase: "https://accounts.zoho.eu",
			sprintsApiBase: "https://sprintsapi.zoho.eu/zsapi",
		});
		expect(resolveZohoHosts("au").sprintsApiBase).toBe("https://sprintsapi.zoho.com.au/zsapi");
		expect(resolveZohoHosts("cn").accountsBase).toBe("https://accounts.zoho.com.cn");
	});

	it("points at the api console of the same region", () => {
		expect(resolveZohoApiConsoleUrl("eu")).toBe("https://api-console.zoho.eu");
	});
});

describe("zoho value formatting", () => {
	it("formats hours the way the doc's example does, without trailing zeroes", () => {
		expect(formatZohoDuration(1)).toBe("1h");
		expect(formatZohoDuration(1.5)).toBe("1.5h");
		expect(formatZohoDuration(0.25)).toBe("0.25h");
		expect(formatZohoDuration(0)).toBeNull();
		expect(formatZohoDuration(-2)).toBeNull();
		expect(formatZohoDuration(Number.NaN)).toBeNull();
	});

	it("writes an ISO timestamp with the machine's offset", () => {
		const value = formatZohoDate(Date.UTC(2026, 0, 2, 3, 4, 5));
		expect(value).toMatch(/^2026-01-0[123]T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/u);
		expect(new Date(value).getTime()).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
	});

	it("tags the note with the task marker and bounds its length", () => {
		expect(buildZohoNote("[kanban:a]", "line")).toBe("[kanban:a]\nline");
		const long = buildZohoNote("[kanban:a]", "x".repeat(MAX_ZOHO_NOTE_LENGTH * 2));
		expect(long).toHaveLength(MAX_ZOHO_NOTE_LENGTH);
		expect(long.endsWith("…")).toBe(true);
	});
});

describe("recognising our own log entries", () => {
	const entries = [
		{ logId: "l1", itemId: "i-1", notes: "see [kanban:a] here" },
		{ logId: "l2", itemId: "i-1", notes: "someone else's" },
		{ logId: "l3", itemId: "i-2", notes: "[kanban:a]" },
	] as unknown as Parameters<typeof findOwnZohoLogs>[0];

	it("matches the marker and the item, not the marker alone", () => {
		expect(findOwnZohoLogs(entries, "i-1", "[kanban:a]").map((entry) => entry.logId)).toEqual(["l1"]);
	});

	it("finds nothing when the note was stripped", () => {
		expect(findOwnZohoLogs(entries, "i-1", "[kanban:other]")).toEqual([]);
	});
});

describe("planning a publish", () => {
	it("refuses without a finalized report", () => {
		const plan = planZohoTimePublish({ ...basePlan, report: null });
		expect(plan.outcome).toBe("not_finalized");
		expect(plan.shouldAdd).toBe(false);
	});

	it("refuses when the project is not mapped", () => {
		expect(planZohoTimePublish({ ...basePlan, mapping: { ...MAPPING, projectId: null } }).outcome).toBe("no_mapping");
	});

	it("refuses when the item or its sprint is missing", () => {
		expect(planZohoTimePublish({ ...basePlan, mapping: { ...MAPPING, itemId: null } }).outcome).toBe("no_mapping");
		expect(planZohoTimePublish({ ...basePlan, mapping: { ...MAPPING, sprintId: null } }).outcome).toBe("no_mapping");
	});

	it("refuses without a user to attribute the hours to", () => {
		expect(planZohoTimePublish({ ...basePlan, userId: null }).outcome).toBe("no_mapping");
	});

	it("refuses a zero total and a report with no stored total", () => {
		expect(planZohoTimePublish({ ...basePlan, report: report(0) }).outcome).toBe("nothing_to_log");
		expect(planZohoTimePublish({ ...basePlan, report: report(null) }).outcome).toBe("not_finalized");
	});

	it("logs the report's own total, tagged with the marker, on the publish date", () => {
		const plan = planZohoTimePublish(basePlan);
		expect(plan.outcome).toBe("published");
		expect(plan.hours).toBe(1.5);
		expect(plan.durationLabel).toBe("1.5h");
		expect(plan.notes).toBe("[kanban:task-a]\nTask: Fix refund\nProblem: broken");
		expect(plan.date).toBe(formatZohoDate(basePlan.now));
		expect(plan.billable).toBe(false);
		expect(plan.shouldAdd).toBe(true);
	});

	it("replaces what a previous publish wrote instead of adding a second entry", () => {
		const plan = planZohoTimePublish({
			...basePlan,
			existingLogs: [{ logId: "l1", itemId: "i-1", notes: "[kanban:task-a]\nold", durationMs: 1_800_000 }] as never,
		});
		expect(plan.outcome).toBe("replaced");
		expect(plan.deleteLogIds).toEqual(["l1"]);
	});

	it("previews the same numbers without deciding the outcome", () => {
		const plan = planZohoTimePublish({ ...basePlan, dryRun: true });
		expect(plan.outcome).toBe("preview");
		expect(plan.durationLabel).toBe("1.5h");
		expect(plan.deleteLogIds).toEqual([]);
	});

	it("refuses to double-bill when a receipt exists but the entry cannot be proven ours", () => {
		const plan = planZohoTimePublish({
			...basePlan,
			alreadyPublished: true,
			// Same item, same duration, but no marker — so it may well be ours, renamed in Zoho.
			existingLogs: [{ logId: "l9", itemId: "i-1", notes: null, durationMs: 5_400_000 }] as never,
		});
		expect(plan.outcome).toBe("ambiguous_existing");
		expect(plan.error).toContain("no Kanban marker");
	});

	it("publishes when a receipt exists but nothing comparable is in Zoho", () => {
		const plan = planZohoTimePublish({
			...basePlan,
			alreadyPublished: true,
			existingLogs: [{ logId: "l9", itemId: "i-1", notes: null, durationMs: 1_800_000 }] as never,
		});
		expect(plan.outcome).toBe("published");
	});
});

describe("reading Zoho's envelopes", () => {
	it("decodes positional rows through the prop map", () => {
		const decoded = decodeZohoPositional(
			zohoRows("teamJObj", "team_prop", { "t-1": ["Support", 7] }, { teamName: 0, userCount: 1 }),
		);
		expect(decoded?.rows).toHaveLength(1);
		expect(readZohoField(decoded?.rows[0]?.values ?? [], decoded?.prop ?? {}, "teamName")).toBe("Support");
	});

	it("decodes a plain array of objects too, because not every listing uses the map", () => {
		expect(readZohoOptions({ data: [{ id: "p-1", projectName: "Portal" }] })).toEqual([
			{ id: "p-1", name: "Portal", detail: null },
		]);
	});

	it("returns an empty list for an unexpected shape instead of throwing", () => {
		expect(readZohoOptions({ status: "success" })).toEqual([]);
		expect(decodeZohoPositional("nope")).toBeNull();
	});

	it("reads a log entry through `log_prop`, capitalised `Owner` included", () => {
		const raw = zohoRows(
			"logJObj",
			"log_prop",
			{
				"log-1": [
					"s-1",
					"12",
					"Fix refund",
					"log-1",
					"u-1",
					"2026-12-23T00:00:00Z",
					"5400000",
					"i-1",
					1,
					"",
					"u-1",
					"",
					"[kanban:a]",
				],
			},
			{
				sprintId: 0,
				itemNo: 1,
				itemName: 2,
				tLogId: 3,
				Owner: 4,
				logDate: 5,
				logTime: 6,
				itemId: 7,
				billableType: 8,
				addedBy: 11,
				logNotes: 12,
			},
		);
		expect(readZohoLogEntries(raw)).toEqual([
			{
				logId: "log-1",
				itemId: "i-1",
				itemName: "Fix refund",
				itemNo: "12",
				sprintId: "s-1",
				userId: "u-1",
				loggedAt: "2026-12-23T00:00:00Z",
				durationMs: 5_400_000,
				billable: true,
				notes: "[kanban:a]",
			},
		]);
	});
});
