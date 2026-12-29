import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	MAX_FOCUS_SESSIONS,
	MAX_FOCUS_TIME_DELTA_MS,
	readTaskTimeRecord,
	recordTaskAgentTime,
	recordTaskDoneAt,
	recordTaskFocusTime,
	recordTaskTimeEstimate,
	resolveLatestTaskTimeReport,
	saveTaskFocusGapVerdict,
	saveTaskManualEntries,
	saveTaskTimeReport,
} from "../../../src/time-tracking/time-tracking-store";

let storeDir: string;

beforeEach(async () => {
	storeDir = await mkdtemp(join(tmpdir(), "kanban-time-store-"));
	process.env.KANBAN_TIME_TRACKING_STORE_DIR = storeDir;
});

afterEach(async () => {
	delete process.env.KANBAN_TIME_TRACKING_STORE_DIR;
	await rm(storeDir, { recursive: true, force: true });
});

describe("time tracking store", () => {
	it("starts empty and adds clamped focused time", async () => {
		expect((await readTaskTimeRecord("/repo/one", "task-a")).timeFocussedMs).toBe(0);
		expect((await recordTaskFocusTime("/repo/one", "task-a", { deltaMs: 30_000 })).timeFocussedMs).toBe(30_000);
		expect((await recordTaskFocusTime("/repo/one", "task-a", { deltaMs: 15_000 })).timeFocussedMs).toBe(45_000);
		// A single delta larger than one flush window is dropped to the cap, never booked whole.
		const capped = await recordTaskFocusTime("/repo/one", "task-a", { deltaMs: MAX_FOCUS_TIME_DELTA_MS * 10 });
		expect(capped.timeFocussedMs).toBe(45_000 + MAX_FOCUS_TIME_DELTA_MS);
	});

	it("ignores a non-positive delta", async () => {
		await recordTaskFocusTime("/repo/one", "task-a", { deltaMs: 30_000 });
		expect((await recordTaskFocusTime("/repo/one", "task-a", { deltaMs: 0 })).timeFocussedMs).toBe(30_000);
		expect((await recordTaskFocusTime("/repo/one", "task-a", { deltaMs: -5_000 })).timeFocussedMs).toBe(30_000);
	});

	it("extends one focus session per id instead of appending a row per heartbeat", async () => {
		await recordTaskFocusTime("/repo/one", "task-a", {
			deltaMs: 15_000,
			session: { id: "s1", startedAt: 1_000, endedAt: 16_000 },
		});
		const record = await recordTaskFocusTime("/repo/one", "task-a", {
			deltaMs: 15_000,
			session: { id: "s1", startedAt: 1_000, endedAt: 31_000 },
		});
		expect(record.focusSessions).toEqual([{ id: "s1", startedAt: 1_000, endedAt: 31_000 }]);
	});

	it("keeps the newest focus sessions and drops the oldest", async () => {
		for (let index = 0; index < MAX_FOCUS_SESSIONS + 5; index += 1) {
			await recordTaskFocusTime("/repo/one", "task-a", {
				deltaMs: 1_000,
				session: { id: `s${index}`, startedAt: index * 10_000, endedAt: index * 10_000 + 1_000 },
			});
		}
		const record = await readTaskTimeRecord("/repo/one", "task-a");
		expect(record.focusSessions).toHaveLength(MAX_FOCUS_SESSIONS);
		expect(record.focusSessions[0]?.id).toBe("s5");
	});

	it("adds agent time as a delta and ignores a non-positive one", async () => {
		expect(await recordTaskAgentTime("/repo/one", "task-a", 60_000)).toBe(60_000);
		expect(await recordTaskAgentTime("/repo/one", "task-a", 30_000)).toBe(90_000);
		expect(await recordTaskAgentTime("/repo/one", "task-a", 0)).toBe(90_000);
	});

	it("remembers each gap verdict once", async () => {
		await saveTaskFocusGapVerdict("/repo/one", "task-a", { key: "s1>s2", accepted: false, at: 10 });
		const record = await saveTaskFocusGapVerdict("/repo/one", "task-a", { key: "s1>s2", accepted: true, at: 20 });
		expect(record.focusGapVerdicts).toEqual([{ key: "s1>s2", accepted: false, at: 10 }]);
	});

	it("stores an estimate, clamps it and keeps the previous value when one is omitted", async () => {
		const first = await recordTaskTimeEstimate("/repo/one", "task-a", {
			preMs: 30 * 60 * 1000,
			postMs: 30 * 60 * 1000,
			reason: "bug report",
		});
		expect(first.estimatedPreMs).toBe(30 * 60 * 1000);
		const second = await recordTaskTimeEstimate("/repo/one", "task-a", {
			preMs: null,
			postMs: 99 * 60 * 60 * 1000,
			reason: null,
		});
		expect(second.estimatedPreMs).toBe(30 * 60 * 1000);
		expect(second.estimatedPostMs).toBe(4 * 60 * 60 * 1000);
		expect(second.estimatedReason).toBe("bug report");
	});

	it("stamps doneAt once and never moves it", async () => {
		await recordTaskDoneAt("/repo/one", "task-a", 1000);
		await recordTaskDoneAt("/repo/one", "task-a", 2000);
		expect((await readTaskTimeRecord("/repo/one", "task-a")).doneAt).toBe(1000);
	});

	it("migrates a legacy record: userMs and beforeTaskMs fold into focused time", async () => {
		const { writeFile, mkdir } = await import("node:fs/promises");
		const { resolveTimeTrackingStorePath } = await import("../../../src/time-tracking/time-tracking-paths");
		await mkdir(storeDir, { recursive: true });
		await writeFile(
			resolveTimeTrackingStorePath("/repo/one"),
			JSON.stringify({
				version: 1,
				tasks: {
					"task-a": {
						taskId: "task-a",
						userMs: 60_000,
						beforeTaskMs: 30_000,
						manual: [],
						reports: [],
						published: [],
						reportGeneratingSince: null,
						updatedAt: 0,
					},
				},
			}),
			"utf8",
		);
		expect((await readTaskTimeRecord("/repo/one", "task-a")).timeFocussedMs).toBe(90_000);
	});

	it("snaps manual positions to 30-minute steps", async () => {
		const record = await saveTaskManualEntries("/repo/one", "task-a", [
			{ kind: "deployment", ms: 40 * 60 * 1000, label: null },
			{ kind: "other", ms: 50 * 60 * 1000, label: "  Hand-over  " },
		]);
		expect(record.manual.map((entry) => entry.ms)).toEqual([30 * 60 * 1000, 60 * 60 * 1000]);
		expect(record.manual[1]?.label).toBe("Hand-over");
	});

	it("keeps the newest report and clears the generating marker", async () => {
		await saveTaskTimeReport("/repo/one", "task-a", {
			id: "r1",
			generatedAt: 1000,
			language: "de",
			source: "agent",
			markdown: "Aufgabe: eins",
			totalHours: 1,
			trackedMs: 3600_000,
			editedAt: null,
		});
		const record = await saveTaskTimeReport("/repo/one", "task-a", {
			id: "r2",
			generatedAt: 2000,
			language: "de",
			source: "agent",
			markdown: "Aufgabe: zwei",
			totalHours: 2,
			trackedMs: 7200_000,
			editedAt: null,
		});
		expect(record.reportGeneratingSince).toBeNull();
		expect(resolveLatestTaskTimeReport(record)?.id).toBe("r2");
	});

	it("keeps two projects apart", async () => {
		await recordTaskFocusTime("/repo/one", "task-a", { deltaMs: 30_000 });
		expect((await readTaskTimeRecord("/repo/two", "task-a")).timeFocussedMs).toBe(0);
	});

	it("survives a corrupt store file", async () => {
		const { writeFile, mkdir } = await import("node:fs/promises");
		const { resolveTimeTrackingStorePath } = await import("../../../src/time-tracking/time-tracking-paths");
		await mkdir(storeDir, { recursive: true });
		await writeFile(resolveTimeTrackingStorePath("/repo/one"), "{not json", "utf8");
		expect((await readTaskTimeRecord("/repo/one", "task-a")).timeFocussedMs).toBe(0);
	});
});
