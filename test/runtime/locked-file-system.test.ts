import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { createTempDir } from "../utilities/temp-dir";

const lockfileMocks = vi.hoisted(() => ({
	lock: vi.fn(),
	release: vi.fn(async () => {}),
}));

vi.mock("proper-lockfile", () => ({
	lock: lockfileMocks.lock,
}));

import { LockedFileSystem } from "../../src/fs/locked-file-system";

describe("LockedFileSystem", () => {
	beforeEach(() => {
		lockfileMocks.release.mockReset();
		lockfileMocks.release.mockResolvedValue(undefined);
		lockfileMocks.lock.mockReset();
		lockfileMocks.lock.mockResolvedValue(lockfileMocks.release);
	});

	it("installs a non-throwing default onCompromised so a compromise never crashes", async () => {
		const tempDir = createTempDir("kanban-locked-fs-");
		try {
			const filePath = join(tempDir.path, "state.json");
			const lockedFileSystem = new LockedFileSystem();

			await lockedFileSystem.withLock({ path: filePath, type: "file" }, async () => {});

			expect(lockfileMocks.lock).toHaveBeenCalledTimes(1);
			const options = lockfileMocks.lock.mock.calls[0]?.[1] as Record<string, unknown>;
			expect(typeof options.onCompromised).toBe("function");
			// Invoking the default handler must not throw (the old default rethrew from a timer).
			expect(() =>
				(options.onCompromised as (error: Error) => void)(
					Object.assign(new Error("gone"), { code: "ECOMPROMISED" }),
				),
			).not.toThrow();
			expect(lockfileMocks.release).toHaveBeenCalledTimes(1);
		} finally {
			tempDir.cleanup();
		}
	});

	it("swallows a release that rejects (e.g. ERELEASED after a compromise)", async () => {
		const tempDir = createTempDir("kanban-locked-fs-");
		try {
			const filePath = join(tempDir.path, "state.json");
			const lockedFileSystem = new LockedFileSystem();
			lockfileMocks.release.mockRejectedValueOnce(
				Object.assign(new Error("Lock is already released"), { code: "ERELEASED" }),
			);

			const result = await lockedFileSystem.withLock({ path: filePath, type: "file" }, async () => "ok");

			expect(result).toBe("ok");
		} finally {
			tempDir.cleanup();
		}
	});

	it("forwards onCompromised when a handler is provided", async () => {
		const tempDir = createTempDir("kanban-locked-fs-");
		try {
			const filePath = join(tempDir.path, "state.json");
			const lockedFileSystem = new LockedFileSystem();
			const onCompromised = vi.fn();

			await lockedFileSystem.withLock({ path: filePath, type: "file", onCompromised }, async () => {});

			const options = lockfileMocks.lock.mock.calls[0]?.[1] as Record<string, unknown>;
			expect(options.onCompromised).toBe(onCompromised);
		} finally {
			tempDir.cleanup();
		}
	});

	it("keys the lock by its lockfile path, not the shared target", async () => {
		const tempDir = createTempDir("kanban-locked-fs-");
		try {
			const dirPath = join(tempDir.path, "git-common-dir");
			const lockedFileSystem = new LockedFileSystem();

			await lockedFileSystem.withLock(
				{ path: dirPath, type: "directory", lockfileName: "kanban-task-land.lock" },
				async () => {},
			);

			// `proper-lockfile` keys its in-process registry by the path it is asked to lock, so
			// handing it the shared target would let a second lock overwrite a held entry.
			const expectedLockfilePath = join(dirPath, "kanban-task-land.lock");
			expect(lockfileMocks.lock.mock.calls[0]?.[0]).toBe(expectedLockfilePath);
			const options = lockfileMocks.lock.mock.calls[0]?.[1] as Record<string, unknown>;
			expect(options.lockfilePath).toBe(expectedLockfilePath);
		} finally {
			tempDir.cleanup();
		}
	});

	it("acquires a lockfile path repeated in one call only once", async () => {
		const tempDir = createTempDir("kanban-locked-fs-");
		try {
			const filePath = join(tempDir.path, "state.json");
			const lockedFileSystem = new LockedFileSystem();
			const request = { path: filePath, type: "file" as const };

			const result = await lockedFileSystem.withLocks([request, request], async () => "ok");

			expect(result).toBe("ok");
			expect(lockfileMocks.lock).toHaveBeenCalledTimes(1);
			expect(lockfileMocks.release).toHaveBeenCalledTimes(1);
		} finally {
			tempDir.cleanup();
		}
	});
});
