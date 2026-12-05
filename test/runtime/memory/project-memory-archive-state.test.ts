// Watermarks are machine-generated bookkeeping, so reading one is a parse of
// untrusted JSON: a hand-edited or half-written file must degrade to "nothing
// consumed yet" rather than break a consolidation pass.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	applyArchiveWatermarks,
	getArchiveWatermark,
	loadArchiveConsumption,
	normalizeArchiveConsumptionState,
	saveArchiveConsumption,
} from "../../../src/memory/project-memory-archive-state";
import { createTempDir } from "../../utilities/temp-dir";

describe("archive consumption state", () => {
	let previousHome: string | undefined;
	let homeDir: { path: string; cleanup: () => void };

	beforeEach(() => {
		previousHome = process.env.HOME;
		homeDir = createTempDir("kanban-archive-state-home-");
		process.env.HOME = homeDir.path;
		process.env.USERPROFILE = homeDir.path;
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

	it("drops entries that are not a usable watermark", () => {
		const state = normalizeArchiveConsumptionState({
			version: 9,
			consumed: {
				good: { file: "task~1.jsonl", entries: 3 },
				missingFile: { entries: 3 },
				negative: { file: "task.jsonl", entries: -1 },
				notAnObject: "nope",
			},
		});

		expect(state).toEqual({
			version: 1,
			consumed: { good: { file: "task~1.jsonl", entries: 3 } },
		});
	});

	it("treats malformed JSON as nothing consumed", () => {
		expect(normalizeArchiveConsumptionState(null)).toEqual({ version: 1, consumed: {} });
		expect(normalizeArchiveConsumptionState({ consumed: [] })).toEqual({ version: 1, consumed: {} });
	});

	it("round-trips through the workspace state file", async () => {
		await saveArchiveConsumption(
			"state-workspace",
			applyArchiveWatermarks(normalizeArchiveConsumptionState(null), [
				{ taskId: "task-1", watermark: { file: "task-1~2.jsonl", entries: 7 } },
			]),
		);

		const loaded = await loadArchiveConsumption("state-workspace");

		expect(getArchiveWatermark(loaded, "task-1")).toEqual({ file: "task-1~2.jsonl", entries: 7 });
		expect(getArchiveWatermark(loaded, "unknown")).toBeNull();
	});

	it("reads a missing state file as an empty state", async () => {
		expect(await loadArchiveConsumption("never-written")).toEqual({ version: 1, consumed: {} });
	});

	it("updates immutably so a failed pass can keep the previous watermarks", () => {
		const before = normalizeArchiveConsumptionState({
			consumed: { "task-1": { file: "task-1.jsonl", entries: 1 } },
		});

		const after = applyArchiveWatermarks(before, [
			{ taskId: "task-1", watermark: { file: "task-1.jsonl", entries: 4 } },
			{ taskId: "task-2", watermark: { file: "task-2.jsonl", entries: 2 } },
		]);

		expect(before.consumed["task-1"]).toEqual({ file: "task-1.jsonl", entries: 1 });
		expect(after.consumed["task-1"]).toEqual({ file: "task-1.jsonl", entries: 4 });
		expect(after.consumed["task-2"]).toEqual({ file: "task-2.jsonl", entries: 2 });
	});
});
