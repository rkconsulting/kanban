// The archive is permanent: a consolidation pass records how far it read and
// never deletes raw history, so the same files can feed a second consumer (a
// global pass, a text search) and stay an audit trail. Rotation at a size cap is
// what keeps a `{ file, entries }` watermark sound — a truncated file would
// shift every entry index.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	appendArchiveEntries,
	listArchiveTaskIds,
	readArchiveEntries,
	readArchiveEntriesSince,
} from "../../../src/memory/project-memory-archive";
import { getActiveArchiveFileName, listArchiveFileNames } from "../../../src/memory/project-memory-archive-files";
import { getWorkspaceArchiveDir } from "../../../src/memory/project-memory-paths";
import { createTempDir } from "../../utilities/temp-dir";

function entry(content: string, ts: number) {
	return { ts, taskId: "task-1", role: "assistant", content };
}

describe("project memory archive permanence", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };
	let workspaceId: string;
	let workspaceCount = 0;

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-archive-permanence-home-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
		workspaceId = `permanence-workspace-${++workspaceCount}`;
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

	it("seals a full file instead of dropping entries", async () => {
		await appendArchiveEntries(workspaceId, "task-1", [entry("first", 1)]);
		// A 1-byte budget seals the file that now holds both entries.
		await appendArchiveEntries(workspaceId, "task-1", [entry("second", 2)], { maxActiveBytes: 1 });
		await appendArchiveEntries(workspaceId, "task-1", [entry("third", 3)]);

		expect(await listArchiveFileNames(workspaceId, "task-1")).toEqual([
			"task-1~1.jsonl",
			getActiveArchiveFileName("task-1"),
		]);
		expect((await readArchiveEntries(workspaceId, "task-1")).map((item) => item.content)).toEqual([
			"first",
			"second",
			"third",
		]);
	});

	it("keeps rotation numbers increasing and lists tasks once", async () => {
		await appendArchiveEntries(workspaceId, "task-1", [entry("a", 1)], { maxActiveBytes: 1 });
		await appendArchiveEntries(workspaceId, "task-1", [entry("b", 2)], { maxActiveBytes: 1 });
		await appendArchiveEntries(workspaceId, "task-1", [entry("c", 3)]);

		const files = await listArchiveFileNames(workspaceId, "task-1");
		expect(files.slice(0, -1)).toEqual(["task-1~1.jsonl", "task-1~2.jsonl"]);
		expect(files.at(-1)).toBe(getActiveArchiveFileName("task-1"));
		expect(await listArchiveTaskIds(workspaceId)).toEqual(["task-1"]);
	});

	it("returns only what a watermark has not consumed yet", async () => {
		await appendArchiveEntries(workspaceId, "task-1", [entry("first", 1), entry("second", 2)]);

		const initial = await readArchiveEntriesSince(workspaceId, "task-1", null, 10_000);
		expect(initial.entries.map((item) => item.content)).toEqual(["first", "second"]);
		expect(initial.hasMore).toBe(false);
		expect(initial.next).toEqual({ file: getActiveArchiveFileName("task-1"), entries: 2 });

		const repeated = await readArchiveEntriesSince(workspaceId, "task-1", initial.next, 10_000);
		expect(repeated.entries).toEqual([]);
	});

	it("resumes inside a file when the byte budget stops the read", async () => {
		await appendArchiveEntries(workspaceId, "task-1", [
			entry("x".repeat(40), 1),
			entry("y".repeat(40), 2),
			entry("z".repeat(40), 3),
		]);

		const first = await readArchiveEntriesSince(workspaceId, "task-1", null, 45);
		expect(first.entries.map((item) => item.content.startsWith("x"))).toEqual([true]);
		expect(first.hasMore).toBe(true);
		expect(first.next?.entries).toBe(1);

		const second = await readArchiveEntriesSince(workspaceId, "task-1", first.next, 45);
		expect(second.entries.map((item) => item.content.startsWith("y"))).toEqual([true]);
		expect(second.next?.entries).toBe(2);
	});

	it("resumes inside a sealed file and then continues into the next one", async () => {
		await appendArchiveEntries(workspaceId, "task-1", [entry("sealed-one", 1)], { maxActiveBytes: 1 });
		await appendArchiveEntries(workspaceId, "task-1", [entry("active-one", 2)]);

		const first = await readArchiveEntriesSince(workspaceId, "task-1", null, 1000);
		expect(first.entries.map((item) => item.content)).toEqual(["sealed-one", "active-one"]);
		expect(first.next?.file).toBe(getActiveArchiveFileName("task-1"));
	});

	// An explicit prune (archive management) can remove the file a watermark
	// points into. Re-reading from the oldest surviving file costs one redundant
	// merge, never a lost fact, because the memory file already holds the result.
	it("resets to the oldest surviving file when the watermark file is gone", async () => {
		await appendArchiveEntries(workspaceId, "task-1", [entry("gone", 1)], { maxActiveBytes: 1 });
		await appendArchiveEntries(workspaceId, "task-1", [entry("kept", 2)]);
		const prunedFile = "task-1~1.jsonl";
		await rm(join(getWorkspaceArchiveDir(workspaceId), prunedFile), { force: true });

		const result = await readArchiveEntriesSince(workspaceId, "task-1", { file: prunedFile, entries: 5 }, 1000);

		expect(result.entries.map((item) => item.content)).toEqual(["kept"]);
	});
});
