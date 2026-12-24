import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	MAX_USER_TIME_DELTA_MS,
	readTaskTimeRecord,
	recordTaskBeforeTaskTime,
	recordTaskUserTime,
	resolveLatestTaskTimeReport,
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
		expect((await readTaskTimeRecord("/repo/one", "task-a")).userMs).toBe(0);
		expect(await recordTaskUserTime("/repo/one", "task-a", 30_000)).toBe(30_000);
		expect(await recordTaskUserTime("/repo/one", "task-a", 15_000)).toBe(45_000);
		// A single delta larger than one flush window is dropped to the cap, never booked whole.
		expect(await recordTaskUserTime("/repo/one", "task-a", MAX_USER_TIME_DELTA_MS * 10)).toBe(
			45_000 + MAX_USER_TIME_DELTA_MS,
		);
	});

	it("ignores a non-positive delta", async () => {
		await recordTaskUserTime("/repo/one", "task-a", 30_000);
		expect(await recordTaskUserTime("/repo/one", "task-a", 0)).toBe(30_000);
		expect(await recordTaskUserTime("/repo/one", "task-a", -5_000)).toBe(30_000);
	});

	it("keeps the larger before-task measurement instead of doubling it", async () => {
		await recordTaskBeforeTaskTime("/repo/one", "task-a", 60_000);
		await recordTaskBeforeTaskTime("/repo/one", "task-a", 30_000);
		expect((await readTaskTimeRecord("/repo/one", "task-a")).beforeTaskMs).toBe(60_000);
	});

	it("snaps manual positions to 30-minute steps", async () => {
		const record = await saveTaskManualEntries("/repo/one", "task-a", [
			{ kind: "deployment", ms: 40 * 60 * 1000, label: null },
			{ kind: "other", ms: 50 * 60 * 1000, label: "  Hand-over  " },
		]);
		expect(record.manual.map((entry) => entry.ms)).toEqual([30 * 60 * 1000, 60 * 60 * 1000]);
		expect(record.manual[1]?.label).toBe("Hand-over");
	});

	it("keeps the newest report and marks the record finalized", async () => {
		await saveTaskTimeReport("/repo/one", "task-a", {
			id: "r1",
			generatedAt: 1000,
			language: "de",
			source: "agent",
			markdown: "Aufgabe: eins",
			totalHours: 1,
			trackedMs: 3600_000,
		});
		const record = await saveTaskTimeReport("/repo/one", "task-a", {
			id: "r2",
			generatedAt: 2000,
			language: "de",
			source: "agent",
			markdown: "Aufgabe: zwei",
			totalHours: 2,
			trackedMs: 7200_000,
		});
		expect(record.finalizedAt).toBe(2000);
		expect(resolveLatestTaskTimeReport(record)?.id).toBe("r2");
	});

	it("keeps two projects apart", async () => {
		await recordTaskUserTime("/repo/one", "task-a", 30_000);
		expect((await readTaskTimeRecord("/repo/two", "task-a")).userMs).toBe(0);
	});

	it("survives a corrupt store file", async () => {
		const { writeFile, mkdir } = await import("node:fs/promises");
		const { resolveTimeTrackingStorePath } = await import("../../../src/time-tracking/time-tracking-paths");
		await mkdir(storeDir, { recursive: true });
		await writeFile(resolveTimeTrackingStorePath("/repo/one"), "{not json", "utf8");
		expect((await readTaskTimeRecord("/repo/one", "task-a")).userMs).toBe(0);
	});
});
