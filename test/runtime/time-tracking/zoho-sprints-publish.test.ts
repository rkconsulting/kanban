import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { RuntimeTaskTimeRecord, ZohoSprintsMapping } from "../../../src/core/api-contract";
import { readTaskTimeRecord } from "../../../src/time-tracking/time-tracking-store";
import { publishTaskTimeToZohoSprints } from "../../../src/time-tracking/zoho-sprints/zoho-sprints-publish";
import { loadZohoSprintsSettings } from "../../../src/time-tracking/zoho-sprints/zoho-sprints-settings";
import { createZohoFetchStub, zohoRows } from "./zoho-sprints-harness";

const NOW = 1_700_000_000_000;
const WORKSPACE = { workspaceId: "ws-1", workspacePath: "/tmp/zoho-publish-repo" };

const MAPPING: ZohoSprintsMapping = {
	projectId: "p-1",
	projectName: "Portal",
	itemId: "i-1",
	itemName: "Fix refund",
	itemNo: "12",
	sprintId: "s-1",
};

const SETTINGS = {
	dataCenter: "eu" as const,
	clientId: "cid",
	clientSecret: "secret",
	refreshToken: "rt",
	accessToken: "at",
	accessExpiresAt: NOW + 3_600_000,
	accountEmail: "me@example.com",
	teamId: "t-1",
	teamName: "Support",
	userId: "u-1",
	userName: "Rob",
	billable: false,
};

function record(): RuntimeTaskTimeRecord {
	return {
		taskId: "task-a",
		agentTimeMs: 0,
		timeFocussedMs: 0,
		focusSessions: [],
		focusGapVerdicts: [],
		estimatedPreMs: null,
		estimatedPostMs: null,
		estimatedReason: null,
		doneAt: null,
		manual: [],
		reports: [
			{
				id: "r1",
				generatedAt: NOW,
				language: "en",
				source: "agent",
				markdown: "Task: Fix refund\nProblem: broken",
				totalHours: 1.5,
				editedAt: null,
				trackedMs: 5_400_000,
			},
		],
		published: [],
		reportGeneratingSince: null,
		reportError: null,
		updatedAt: NOW,
	};
}

function logRow(logId: string, notes: string): Record<string, unknown> {
	return zohoRows(
		"logJObj",
		"log_prop",
		{ [logId]: ["s-1", "12", "Fix refund", logId, "u-1", "2026-12-23", "5400000", "i-1", 0, "", "u-1", "", notes] },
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
}

let dir = "";
let settingsPath = "";

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "kanban-zoho-publish-"));
	settingsPath = join(dir, "zoho-sprints.json");
	// The task's time record is machine-local as well; keep it out of the real home directory.
	process.env.KANBAN_TIME_TRACKING_STORE_DIR = join(dir, "time-tracking");
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
	delete process.env.KANBAN_TIME_TRACKING_STORE_DIR;
});

/** Built per test: `settingsPath` is assigned in `beforeEach`, so it cannot be captured once. */
function input() {
	return { ...WORKSPACE, taskId: "task-a", settings: SETTINGS, mapping: MAPPING, now: NOW, settingsPath };
}

describe("publishing a task's time", () => {
	it("refuses before any HTTP when the connection is incomplete", async () => {
		const stub = createZohoFetchStub(() => ({ body: {} }));
		const result = await publishTaskTimeToZohoSprints({
			...input(),
			settings: { ...SETTINGS, refreshToken: null },
			record: record(),
			fetchImpl: stub.fetchImpl,
		});
		expect(result).toMatchObject({ ok: false, outcome: "not_connected" });
		expect(stub.requests).toHaveLength(0);
	});

	it("refuses before any HTTP when the task has no item mapping", async () => {
		const stub = createZohoFetchStub(() => ({ body: {} }));
		const result = await publishTaskTimeToZohoSprints({
			...input(),
			mapping: { ...MAPPING, itemId: null },
			record: record(),
			fetchImpl: stub.fetchImpl,
		});
		expect(result).toMatchObject({ ok: false, outcome: "no_mapping" });
		expect(stub.requests).toHaveLength(0);
	});

	it("logs the report's total and keeps a receipt on the task", async () => {
		const stub = createZohoFetchStub((request) =>
			request.method === "GET" ? { body: zohoRows("logJObj", "log_prop", {}, {}) } : { body: { status: "success" } },
		);
		const result = await publishTaskTimeToZohoSprints({
			...input(),
			record: record(),
			fetchImpl: stub.fetchImpl,
		});
		expect(result).toMatchObject({
			ok: true,
			outcome: "published",
			hours: 1.5,
			durationLabel: "1.5h",
			entryCount: 1,
			itemId: "i-1",
			at: NOW,
		});
		expect(stub.requests.map((request) => request.method)).toEqual(["GET", "POST"]);
		expect(stub.lastForm()).toMatchObject({ action: "additemlog", duration: "1.5h", users: "u-1", isbillable: "0" });
		const stored = await readTaskTimeRecord(WORKSPACE.workspacePath, "task-a");
		expect(stored.published).toHaveLength(1);
		expect(stored.published[0]).toMatchObject({ target: "zoho-sprints", hours: 1.5, itemId: "i-1" });
	});

	it("replaces its own previous entry instead of logging the hours twice", async () => {
		const stub = createZohoFetchStub((request) =>
			request.method === "GET"
				? { body: logRow("log-1", "[kanban:task-a]\nTask: Fix refund") }
				: { body: { status: "success" } },
		);
		const result = await publishTaskTimeToZohoSprints({
			...input(),
			record: record(),
			fetchImpl: stub.fetchImpl,
		});
		expect(result).toMatchObject({ ok: true, outcome: "replaced", removedLogIds: ["log-1"] });
		expect(stub.requests.map((request) => request.method)).toEqual(["GET", "DELETE", "POST"]);
	});

	it("reports the rate limit as its own outcome", async () => {
		const stub = createZohoFetchStub(() => ({
			body: { status: "error", errorCode: "7421", message: "Number of API calls exceeded" },
		}));
		const result = await publishTaskTimeToZohoSprints({
			...input(),
			record: record(),
			fetchImpl: stub.fetchImpl,
		});
		expect(result).toMatchObject({ ok: false, outcome: "rate_limited" });
		expect(result.error).toContain("30 API calls per minute");
	});

	it("refreshes an expired access token first and stores the new one", async () => {
		const stub = createZohoFetchStub((request) => {
			if (request.url.pathname.includes("/oauth/v2/token")) {
				return { body: { access_token: "at-new", expires_in: 3600 } };
			}
			return request.method === "GET"
				? { body: zohoRows("logJObj", "log_prop", {}, {}) }
				: { body: { status: "success" } };
		});
		await publishTaskTimeToZohoSprints({
			...input(),
			settings: { ...SETTINGS, accessExpiresAt: NOW - 1 },
			record: record(),
			fetchImpl: stub.fetchImpl,
		});
		expect(stub.requests[0]?.url.origin).toBe("https://accounts.zoho.eu");
		// Zoho does not re-issue the refresh token, so the stored one has to survive.
		expect(loadZohoSprintsSettings(settingsPath)).toMatchObject({ accessToken: "at-new", refreshToken: "rt" });
	});

	it("previews without writing anything", async () => {
		const stub = createZohoFetchStub(() => ({ body: zohoRows("logJObj", "log_prop", {}, {}) }));
		const result = await publishTaskTimeToZohoSprints({
			...input(),
			record: record(),
			fetchImpl: stub.fetchImpl,
			dryRun: true,
		});
		expect(result).toMatchObject({ ok: true, outcome: "preview", hours: 1.5, durationLabel: "1.5h", entryCount: 1 });
		expect(stub.requests.map((request) => request.method)).toEqual(["GET"]);
		expect((await readTaskTimeRecord(WORKSPACE.workspacePath, "task-a")).published).toHaveLength(0);
	});
});
