import { describe, expect, it } from "vitest";

import {
	deleteTaskHandoffsForTask,
	getTaskHandoffsDirPath,
	readTaskHandoffs,
	readTaskHandoffsForOrigin,
	readTaskHandoffsForTarget,
	writeTaskHandoff,
} from "../../../src/workspace/task-handoffs";
import { createTempDir } from "../../utilities/temp-dir";

async function withTemporaryHome<T>(run: () => Promise<T>): Promise<T> {
	const { path: tempHome, cleanup } = createTempDir("kanban-home-task-handoffs-");
	const previousHome = process.env.HOME;
	const previousUserProfile = process.env.USERPROFILE;
	process.env.HOME = tempHome;
	process.env.USERPROFILE = tempHome;
	try {
		return await run();
	} finally {
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		if (previousUserProfile === undefined) {
			delete process.env.USERPROFILE;
		} else {
			process.env.USERPROFILE = previousUserProfile;
		}
		cleanup();
	}
}

function record(originTaskId: string, targetTaskId: string, originProjectPath = "/repo/processor") {
	return {
		originTaskId,
		originProjectPath,
		targetTaskId,
		targetProjectPath: "/repo/manager",
		createdAt: 1,
	};
}

describe("task-handoffs", () => {
	it("round-trips a handoff and finds it from both ends", async () => {
		await withTemporaryHome(async () => {
			await expect(readTaskHandoffs()).resolves.toEqual([]);

			await writeTaskHandoff(record("origin-1", "target-1"));

			expect(getTaskHandoffsDirPath()).toContain("task-handoffs");
			await expect(readTaskHandoffsForOrigin("origin-1")).resolves.toHaveLength(1);
			await expect(readTaskHandoffsForTarget("target-1")).resolves.toHaveLength(1);
			await expect(readTaskHandoffsForOrigin("someone-else")).resolves.toEqual([]);
		});
	});

	it("keeps several follow-ups of one task apart", async () => {
		await withTemporaryHome(async () => {
			await writeTaskHandoff(record("origin-2", "target-a"));
			await writeTaskHandoff({ ...record("origin-2", "target-b"), createdAt: 2 });

			const handoffs = await readTaskHandoffsForOrigin("origin-2");

			expect(handoffs.map((entry) => entry.targetTaskId)).toEqual(["target-a", "target-b"]);
		});
	});

	it("refuses a record without two distinct tasks", async () => {
		await withTemporaryHome(async () => {
			await expect(writeTaskHandoff(record("same", "same"))).rejects.toThrow(/origin task and a different target/u);
		});
	});

	it("drops every record touching a deleted task", async () => {
		await withTemporaryHome(async () => {
			await writeTaskHandoff(record("origin-3", "target-3"));
			await writeTaskHandoff(record("origin-4", "target-3"));
			await writeTaskHandoff(record("origin-4", "target-4"));

			await deleteTaskHandoffsForTask("target-3");

			const remaining = await readTaskHandoffs();
			expect(remaining).toEqual([expect.objectContaining({ originTaskId: "origin-4", targetTaskId: "target-4" })]);
		});
	});
});
