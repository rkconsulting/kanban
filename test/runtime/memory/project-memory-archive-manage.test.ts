// Pruning deletes whole sealed files, never rewrites one: a rewritten file would
// invalidate the `{ file, entries }` watermark a consumer is holding. A digest
// replaces a contiguous old range with one entry at the *lowest* seal index, so
// read order stays correct.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	appendArchiveEntries,
	listArchiveTaskIds,
	readArchiveEntries,
	readArchiveFileEntries,
} from "../../../src/memory/project-memory-archive";
import { executeArchiveDigest, planArchiveDigest } from "../../../src/memory/project-memory-archive-digest";
import { listArchiveFileNames } from "../../../src/memory/project-memory-archive-files";
import {
	describeArchiveWorkspace,
	executeArchivePrune,
	exportArchiveTask,
	planArchivePrune,
} from "../../../src/memory/project-memory-archive-manage";
import {
	applyArchiveWatermarks,
	getArchiveWatermark,
	loadArchiveConsumption,
	saveArchiveConsumption,
} from "../../../src/memory/project-memory-archive-state";
import { createTempDir } from "../../utilities/temp-dir";

const DAY_MS = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 0, 31);
const OLD = NOW - 400 * DAY_MS;
const RECENT = NOW - 1 * DAY_MS;

function entry(content: string, ts: number) {
	return { ts, taskId: "task-1", role: "assistant", content };
}

describe("archive inspection and pruning", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let workspaceId: string;
	let workspaceCount = 0;

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-archive-manage-home-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
		workspaceId = `manage-workspace-${++workspaceCount}`;
	});

	afterEach(() => {
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		delete process.env.USERPROFILE;
		homeDir.cleanup();
	});

	/** Two old sealed files plus a recent active one. */
	async function seed(): Promise<void> {
		await appendArchiveEntries(workspaceId, "task-1", [entry("old one", OLD)], { maxActiveBytes: 1 });
		await appendArchiveEntries(workspaceId, "task-1", [entry("old two", OLD + DAY_MS)], {
			maxActiveBytes: 1,
		});
		await appendArchiveEntries(workspaceId, "task-1", [entry("recent", RECENT)]);
	}

	it("summarizes files, tasks and the workspace", async () => {
		await seed();

		const workspace = await describeArchiveWorkspace(workspaceId, await listArchiveTaskIds(workspaceId));

		expect(workspace.files).toBe(3);
		expect(workspace.entries).toBe(3);
		expect(workspace.bytes).toBeGreaterThan(0);
		expect(workspace.oldestTs).toBe(OLD);
		expect(workspace.newestTs).toBe(RECENT);
		expect(workspace.tasks.map((task) => task.taskId)).toEqual(["task-1"]);
	});

	it("plans only sealed files whose newest entry is older than the cutoff", async () => {
		await seed();

		const plan = await planArchivePrune(workspaceId, ["task-1"], {
			olderThanMs: 365 * DAY_MS,
			now: NOW,
		});

		expect(plan.candidates.map((candidate) => candidate.fileName).sort()).toEqual([
			"task-1~1.jsonl",
			"task-1~2.jsonl",
		]);
		expect(plan.deletedEntries).toBe(2);
		// The active file is never a candidate: it holds the newest data.
		expect(plan.candidates.some((candidate) => !candidate.fileName.includes("~"))).toBe(false);
	});

	it("keeps a sealed file that straddles the cutoff and reports it", async () => {
		await appendArchiveEntries(workspaceId, "task-1", [entry("old", OLD)], { maxActiveBytes: 1 });
		await appendArchiveEntries(workspaceId, "task-1", [entry("recent", RECENT)], {
			maxActiveBytes: 1,
		});

		const plan = await planArchivePrune(workspaceId, ["task-1"], {
			olderThanMs: 365 * DAY_MS,
			now: NOW,
		});

		expect(plan.candidates.map((candidate) => candidate.fileName)).toEqual(["task-1~1.jsonl"]);
		expect(plan.straddling.map((item) => item.fileName)).toEqual(["task-1~2.jsonl"]);
	});

	it("deletes the planned files and resets a watermark that pointed into them", async () => {
		await seed();
		await saveArchiveConsumption(
			workspaceId,
			applyArchiveWatermarks(await loadArchiveConsumption(workspaceId), [
				{ taskId: "task-1", watermark: { file: "task-1~1.jsonl", entries: 1 } },
			]),
		);
		const plan = await planArchivePrune(workspaceId, ["task-1"], {
			olderThanMs: 365 * DAY_MS,
			now: NOW,
		});

		const result = await executeArchivePrune(workspaceId, plan);

		expect(result.deletedFiles).toBe(2);
		expect(result.resetWatermarks).toEqual(["task-1"]);
		expect(await listArchiveFileNames(workspaceId, "task-1")).toEqual(["task-1.jsonl"]);
		expect(getArchiveWatermark(await loadArchiveConsumption(workspaceId), "task-1")).toBeNull();
		// The surviving active file is untouched.
		expect((await readArchiveFileEntries(workspaceId, "task-1.jsonl")).map((item) => item.content)).toEqual([
			"recent",
		]);
	});

	it("exports every entry with the file it came from", async () => {
		await seed();

		const exported = await exportArchiveTask(workspaceId, "task-1");

		expect(exported.map((item) => item.content)).toEqual(["old one", "old two", "recent"]);
		expect(exported.map((item) => item.archiveFile)).toEqual(["task-1~1.jsonl", "task-1~2.jsonl", "task-1.jsonl"]);
	});

	it("digests a contiguous old range into the lowest seal index", async () => {
		await seed();
		const plan = await planArchiveDigest(workspaceId, ["task-1"], {
			olderThanMs: 365 * DAY_MS,
			now: NOW,
			minEntries: 1,
		});

		expect(plan.tasks).toHaveLength(1);
		const result = await executeArchiveDigest(
			{
				resolveLaunchConfig: async () => ({
					providerId: "cline",
					modelId: "test-model",
					apiKey: null,
					baseUrl: null,
				}),
				runCompletion: async () => "- the old work was about retries",
			},
			workspaceId,
			plan,
		);

		expect(result.ok).toBe(true);
		expect(result.tasks).toHaveLength(1);
		expect(result.tasks[0]).toMatchObject({ taskId: "task-1", files: 2, entries: 2 });
		expect(result.tasks[0]?.digestBytes).toBeGreaterThan(0);
		// The digest sorts where the oldest file was, so read order is still correct.
		expect(await listArchiveFileNames(workspaceId, "task-1")).toEqual(["task-1~1.jsonl", "task-1.jsonl"]);
		const entries = await readArchiveEntries(workspaceId, "task-1");
		expect(entries[0]?.role).toBe("summary");
		expect(entries[0]?.meta).toMatchObject({ kind: "digest" });
		expect(entries.at(-1)?.content).toBe("recent");
	});

	it("skips a range too small to be worth a model call", async () => {
		await seed();

		const plan = await planArchiveDigest(workspaceId, ["task-1"], {
			olderThanMs: 365 * DAY_MS,
			now: NOW,
			minEntries: 10,
		});

		expect(plan.tasks).toEqual([]);
		expect(plan.tooSmall).toEqual(["task-1"]);
	});
});
