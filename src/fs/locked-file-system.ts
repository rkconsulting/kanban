import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { LockOptions } from "proper-lockfile";
import * as lockfile from "proper-lockfile";

import { reportRuntimeWarning } from "../core/runtime-logger";

const DEFAULT_LOCK_STALE_MS = 10_000;
const DEFAULT_LOCK_RETRIES: NonNullable<LockOptions["retries"]> = {
	retries: 200,
	factor: 1,
	minTimeout: 25,
	maxTimeout: 50,
	randomize: false,
};

interface BaseLockRequest {
	path: string;
	staleMs?: number;
	retries?: LockOptions["retries"];
	onCompromised?: LockOptions["onCompromised"];
}

export interface FileLockRequest extends BaseLockRequest {
	type?: "file";
	lockfilePath?: string;
}

export interface DirectoryLockRequest extends BaseLockRequest {
	type: "directory";
	lockfileName?: string;
	lockfilePath?: string;
}

export type LockRequest = FileLockRequest | DirectoryLockRequest;

/** True when `withLock` gave up waiting because somebody else still holds the lock. */
export function isLockBusyError(error: unknown): boolean {
	return typeof error === "object" && error !== null && "code" in error && error.code === "ELOCKED";
}

interface NormalizedLockRequest {
	path: string;
	options: LockOptions;
	sortKey: string;
}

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
 * A compromised lock means exclusivity was lost - the machine slept past the stale
 * window, or another process stole a stale lock. `proper-lockfile`'s default handler
 * throws from a background timer, which is an uncaught exception that crashes the whole
 * runtime. That must never happen: log it and let the in-flight operation finish. Every
 * locked operation here is idempotent or atomic (git refuses cleanly, file writes are
 * temp + rename), so completing after a compromise is safe and self-heals on the next
 * attempt. Callers that want stricter behaviour can still pass their own handler.
 */
function defaultOnCompromised(lockfilePath: string): LockOptions["onCompromised"] {
	return (error: Error) => {
		const message = error instanceof Error ? error.message : String(error);
		reportRuntimeWarning(`lock compromised on ${lockfilePath}: ${message}`);
	};
}

function createLockOptions(request: LockRequest, lockfilePath: string): LockOptions {
	const onCompromised =
		typeof request.onCompromised === "function" ? request.onCompromised : defaultOnCompromised(lockfilePath);
	return {
		stale: request.staleMs ?? DEFAULT_LOCK_STALE_MS,
		retries: request.retries ?? DEFAULT_LOCK_RETRIES,
		realpath: false,
		lockfilePath,
		onCompromised,
	};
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
	private async normalizeLockRequest(request: LockRequest): Promise<NormalizedLockRequest> {
		if (request.type === "directory") {
			await mkdir(request.path, { recursive: true });
			const lockfilePath = request.lockfilePath ?? join(request.path, request.lockfileName ?? ".lock");
			return {
				path: request.path,
				options: createLockOptions(request, lockfilePath),
				sortKey: lockfilePath,
			};
		}

		await mkdir(dirname(request.path), { recursive: true });
		const lockfilePath = request.lockfilePath ?? `${request.path}.lock`;
		return {
			path: request.path,
			options: createLockOptions(request, lockfilePath),
			sortKey: lockfilePath,
		};
	}

	async withLock<T>(request: LockRequest, operation: () => Promise<T>): Promise<T> {
		return await this.withLocks([request], operation);
	}

	async withLocks<T>(requests: readonly LockRequest[], operation: () => Promise<T>): Promise<T> {
		const normalizedRequests = await Promise.all(
			requests.map(async (request) => await this.normalizeLockRequest(request)),
		);
		const orderedRequests = normalizedRequests
			.slice()
			.sort((left, right) => left.sortKey.localeCompare(right.sortKey));
		const releases: Array<() => Promise<void>> = [];
		try {
			for (const request of orderedRequests) {
				releases.push(await lockfile.lock(request.path, request.options));
			}
			return await operation();
		} finally {
			for (const release of releases.reverse()) {
				try {
					await release();
				} catch {
					// A compromised or already-released lock cannot be released cleanly
					// (`ERELEASED`). Swallow it so it never masks the operation result.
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
