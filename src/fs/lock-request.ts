// Turning a lock request into `proper-lockfile` options.
//
// The one thing to know here is what a lock's identity is. `proper-lockfile` keeps an in-process
// registry keyed by the path it is asked to lock (its `lock()` target), while the lock directory
// it creates comes from `options.lockfilePath`. The two coincide only as long as every lock has a
// target path of its own, which is not true in Kanban: the git common dir carries the
// base-branch-sync, task-land and worktree-setup locks. Keyed by that shared target, a second
// lock overwrote the still-held first one's registry entry, so its release failed with
// `ENOTACQUIRED` (leaving the lock directory behind) and its refresh timer then threw
// `Cannot read properties of undefined (reading 'updateTimeout')` out of an fs callback and took
// the runtime down. The lockfile path is the lock's identity on disk, so that is the key the
// registry has to use: `normalizeLockRequest` reports it for `LockedFileSystem` to lock.
import { mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { LockOptions } from "proper-lockfile";

import { reportRuntimeWarning } from "../core/runtime-logger";

const DEFAULT_LOCK_STALE_MS = 10_000;
const DEFAULT_LOCK_RETRIES: NonNullable<LockOptions["retries"]> = {
	retries: 200,
	factor: 1,
	minTimeout: 25,
	maxTimeout: 50,
	randomize: false,
};

export interface BaseLockRequest {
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

export interface NormalizedLockRequest {
	/**
	 * Lock directory, and the lock's identity: the path handed to `lockfile.lock()` so the
	 * in-process registry is keyed per lock instead of per target path.
	 */
	lockfilePath: string;
	options: LockOptions;
}

function hasErrorCode(error: unknown, code: string): boolean {
	return typeof error === "object" && error !== null && "code" in error && (error as { code?: unknown }).code === code;
}

/** True when `withLock` gave up waiting because somebody else still holds the lock. */
export function isLockBusyError(error: unknown): boolean {
	return hasErrorCode(error, "ELOCKED");
}

/** Releasing a lock this process no longer owns; the compromise was already reported. */
export function isLockAlreadyReleasedError(error: unknown): boolean {
	return hasErrorCode(error, "ERELEASED");
}

export function describeLockError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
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
		reportRuntimeWarning(`lock compromised on ${lockfilePath}: ${describeLockError(error)}`);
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

export async function normalizeLockRequest(request: LockRequest): Promise<NormalizedLockRequest> {
	if (request.type === "directory") {
		await mkdir(request.path, { recursive: true });
		const lockfilePath = request.lockfilePath ?? join(request.path, request.lockfileName ?? ".lock");
		return { lockfilePath, options: createLockOptions(request, lockfilePath) };
	}

	await mkdir(dirname(request.path), { recursive: true });
	const lockfilePath = request.lockfilePath ?? `${request.path}.lock`;
	return { lockfilePath, options: createLockOptions(request, lockfilePath) };
}

/** One lock per lockfile path: a request repeated in the same call would wait on itself. */
export function dedupeLockRequests(requests: readonly NormalizedLockRequest[]): NormalizedLockRequest[] {
	const seen = new Set<string>();
	return requests.filter((request) => {
		if (seen.has(request.lockfilePath)) {
			return false;
		}
		seen.add(request.lockfilePath);
		return true;
	});
}
