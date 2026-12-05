import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
	deleteTaskWorktreeState,
	getTaskWorktreeStateDirPath,
	readTaskWorktreeState,
	refreshTaskWorktreeState,
	saveTaskWorktreeState,
} from "../../src/workspace/task-worktree-state";
import { createTempDir } from "../utilities/temp-dir";

const HEAD_COMMIT = "c0e025f0000000000000000000000000000000aa";

async function withTemporaryHome<T>(run: () => Promise<T>): Promise<T> {
	const { path: tempHome, cleanup } = createTempDir("kanban-home-worktree-state-");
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

describe.sequential("task-worktree-state", () => {
	it("round-trips a saved worktree head commit", async () => {
		await withTemporaryHome(async () => {
			await expect(readTaskWorktreeState("task-a")).resolves.toBeNull();

			await saveTaskWorktreeState({
				taskId: "task-a",
				baseRef: "main",
				headCommit: HEAD_COMMIT,
				savedAt: 1234,
			});

			await expect(readTaskWorktreeState("task-a")).resolves.toEqual({
				taskId: "task-a",
				baseRef: "main",
				headCommit: HEAD_COMMIT,
				savedAt: 1234,
				linkedCheckouts: [],
			});
			expect(existsSync(join(getTaskWorktreeStateDirPath(), "task-a.json"))).toBe(true);
		});
	});

	it("rejects an invalid head commit", async () => {
		await withTemporaryHome(async () => {
			await expect(
				saveTaskWorktreeState({
					taskId: "task-a",
					baseRef: "main",
					headCommit: "not-a-commit",
				}),
			).rejects.toThrow(/Invalid task worktree head commit/u);
		});
	});

	it("ignores unreadable or malformed records", async () => {
		await withTemporaryHome(async () => {
			const stateDir = getTaskWorktreeStateDirPath();
			mkdirSync(stateDir, { recursive: true });
			writeFileSync(join(stateDir, "broken.json"), "{not json", "utf8");
			writeFileSync(join(stateDir, "shape.json"), JSON.stringify({ taskId: "shape" }), "utf8");

			await expect(readTaskWorktreeState("broken")).resolves.toBeNull();
			await expect(readTaskWorktreeState("shape")).resolves.toBeNull();
		});
	});

	it("keeps savedAt stable while the head commit is unchanged", async () => {
		await withTemporaryHome(async () => {
			await saveTaskWorktreeState({
				taskId: "task-b",
				baseRef: "main",
				headCommit: HEAD_COMMIT,
				savedAt: 4321,
			});

			await refreshTaskWorktreeState({
				taskId: "task-b",
				baseRef: "main",
				headCommit: HEAD_COMMIT,
			});
			await expect(readTaskWorktreeState("task-b")).resolves.toMatchObject({ savedAt: 4321 });

			await refreshTaskWorktreeState({
				taskId: "task-b",
				baseRef: "main",
				headCommit: "d2442880000000000000000000000000000000bb",
			});
			const refreshed = await readTaskWorktreeState("task-b");
			expect(refreshed?.headCommit).toBe("d2442880000000000000000000000000000000bb");
			expect(refreshed?.savedAt).toBeGreaterThan(4321);

			const raw = readFileSync(join(getTaskWorktreeStateDirPath(), "task-b.json"), "utf8");
			expect(raw).toContain("d2442880000000000000000000000000000000bb");
		});
	});

	it("deletes a record", async () => {
		await withTemporaryHome(async () => {
			await saveTaskWorktreeState({ taskId: "task-c", baseRef: "main", headCommit: HEAD_COMMIT });
			await deleteTaskWorktreeState("task-c");
			await expect(readTaskWorktreeState("task-c")).resolves.toBeNull();
			// Deleting twice stays quiet.
			await expect(deleteTaskWorktreeState("task-c")).resolves.toBeUndefined();
		});
	});
});
