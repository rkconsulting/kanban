// Regression guard for the lock registry key.
//
// `proper-lockfile` keys its in-process registry by the path it is asked to lock, so locking the
// shared *target* let a second lock (a land's base-branch sync) overwrite a still-held lock's
// entry: the held lock's release failed with `ENOTACQUIRED`, stranding its lock directory, and its
// refresh timer then threw `Cannot read properties of undefined (reading 'updateTimeout')` out of
// an fs callback - an uncaught exception in the running runtime. This file uses the real library
// (no mock) because the defect is inside it.
import { existsSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { LockedFileSystem } from "../../src/fs/locked-file-system";
import { createTempDir } from "../utilities/temp-dir";

// `proper-lockfile` refreshes a held lock every `stale/2` and floors that interval at 1000 ms, so
// a stale window of 2 s is the shortest one whose refresh chain can be observed.
const SHORT_STALE_MS = 2_000;
const REFRESH_WAIT_MS = 1_300;

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

describe("LockedFileSystem lock identities", () => {
	it("keeps a nested second lock on the same target from orphaning the first", async () => {
		const tempDir = createTempDir("kanban-lock-keys-");
		const uncaught: unknown[] = [];
		const onUncaught = (error: unknown) => uncaught.push(error);
		// The failure this guards against escapes a background timer, so only the process handler
		// sees it; without ours vitest would report it as an unhandled error instead.
		process.on("uncaughtException", onUncaught);
		try {
			const lockedFileSystem = new LockedFileSystem();
			const target = join(tempDir.path, "git-common-dir");
			const firstLock = join(target, "kanban-task-land.lock");
			const secondLock = join(target, "kanban-base-branch-sync.lock");

			const result = await lockedFileSystem.withLock(
				{ path: target, type: "directory", lockfileName: "kanban-task-land.lock", staleMs: SHORT_STALE_MS },
				async () => {
					// A land holds its lock while its base-branch sync takes a second one on the same
					// git common dir.
					await lockedFileSystem.withLock(
						{
							path: target,
							type: "directory",
							lockfileName: "kanban-base-branch-sync.lock",
							staleMs: SHORT_STALE_MS,
						},
						async () => {
							expect(existsSync(firstLock)).toBe(true);
							expect(existsSync(secondLock)).toBe(true);
						},
					);
					expect(existsSync(secondLock)).toBe(false);
					// Let the still-held lock's refresh chain run now that the second lock is gone.
					await new Promise((resolve) => setTimeout(resolve, REFRESH_WAIT_MS));
					expect(existsSync(firstLock)).toBe(true);
					return "held";
				},
			);

			expect(result).toBe("held");
			// The held lock kept its registry entry, so its release removed the lock directory.
			expect(existsSync(firstLock)).toBe(false);
			expect(existsSync(secondLock)).toBe(false);
			expect(uncaught.map(describeError)).toEqual([]);
		} finally {
			process.off("uncaughtException", onUncaught);
			tempDir.cleanup();
		}
	}, 15_000);
});
