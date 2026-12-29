import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import * as lockfile from "proper-lockfile";

import { reportRuntimeWarning } from "../core/runtime-logger";
import type { LockRequest } from "./lock-request";
import {
	dedupeLockRequests,
	describeLockError,
	isLockAlreadyReleasedError,
	normalizeLockRequest,
} from "./lock-request";

export {
	type DirectoryLockRequest,
	type FileLockRequest,
	isLockBusyError,
	type LockRequest,
} from "./lock-request";

export interface AtomicTextWriteOptions {
	lock?: LockRequest | null;
	executable?: boolean;
	/**
	 * Explicit permission bits, e.g. `0o600` for a file that holds credential bindings. Applied on
	 * every successful write, including the unchanged-content path, so tightening a file's mode does
	 * not require changing its content.
	 */
	mode?: number;
}

/**
 * Apply the caller's permission bits. `executable` wins over `mode` because it is the older option
 * and a file cannot be both a settings blob and a script.
 */
async function applyFileMode(path: string, options: AtomicTextWriteOptions): Promise<void> {
	if (options.executable) {
		await chmod(path, 0o755);
		return;
	}
	if (options.mode !== undefined) {
		await chmod(path, options.mode);
	}
}

async function readFileIfExists(path: string): Promise<string | null> {
	try {
		return await readFile(path, "utf8");
	} catch (error) {
		if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") {
			return null;
		}
		throw error;
	}
}

export class LockedFileSystem {
	async withLock<T>(request: LockRequest, operation: () => Promise<T>): Promise<T> {
		return await this.withLocks([request], operation);
	}

	async withLocks<T>(requests: readonly LockRequest[], operation: () => Promise<T>): Promise<T> {
		const orderedRequests = dedupeLockRequests(
			await Promise.all(requests.map(async (request) => await normalizeLockRequest(request))),
		).sort((left, right) => left.lockfilePath.localeCompare(right.lockfilePath));
		const releases: Array<{ lockfilePath: string; release: () => Promise<void> }> = [];
		try {
			for (const request of orderedRequests) {
				// Lock the lockfile path rather than the target: the two are the same directory on
				// disk, but `proper-lockfile` keys its in-process registry by the lock *target*, and
				// the git common dir carries the base-branch-sync, task-land and worktree-setup
				// locks. Keyed by that shared target, a second lock overwrote a held one's registry
				// entry - see `lock-request.ts` for what that cost.
				const release = await lockfile.lock(request.lockfilePath, request.options);
				releases.push({ lockfilePath: request.lockfilePath, release });
			}
			return await operation();
		} finally {
			for (const held of releases.reverse()) {
				try {
					await held.release();
				} catch (error) {
					// A compromised or already-released lock cannot be released cleanly (`ERELEASED`)
					// and the compromise was already reported. Anything else means this process no
					// longer owns the registry entry, which also strands the lock directory on disk.
					if (!isLockAlreadyReleasedError(error)) {
						reportRuntimeWarning(`failed to release lock ${held.lockfilePath}: ${describeLockError(error)}`);
					}
				}
			}
		}
	}

	async writeTextFileAtomic(path: string, content: string, options: AtomicTextWriteOptions = {}): Promise<void> {
		const lockRequest: LockRequest | null =
			options.lock === undefined
				? {
						path,
						type: "file" as const,
					}
				: options.lock;
		const writeOperation = async () => {
			const existingContent = await readFileIfExists(path);
			if (existingContent === content) {
				await applyFileMode(path, options);
				return;
			}
			await mkdir(dirname(path), { recursive: true });
			const tempPath = `${path}.tmp.${process.pid}.${Date.now()}.${randomUUID()}`;
			await writeFile(tempPath, content, "utf8");
			await rename(tempPath, path);
			await applyFileMode(path, options);
		};
		if (lockRequest) {
			await this.withLock(lockRequest, writeOperation);
			return;
		}
		await writeOperation();
	}

	async writeJsonFileAtomic(
		path: string,
		payload: unknown,
		options: Omit<AtomicTextWriteOptions, "executable"> = {},
	): Promise<void> {
		await this.writeTextFileAtomic(path, JSON.stringify(payload, null, 2), options);
	}

	async removePath(path: string, options: { lock: LockRequest; recursive?: boolean; force?: boolean }): Promise<void> {
		await this.withLock(options.lock, async () => {
			await rm(path, {
				recursive: options.recursive,
				force: options.force,
			});
		});
	}
}

export const lockedFileSystem = new LockedFileSystem();
