// Promotes a fully prepared worktree directory into place.
//
// The replacement is built at a sibling staging path and only renamed onto the live path once
// it is complete, so a running agent never sees the live directory disappear for the length of
// a `git worktree add` (which is how a tool call could fail once and succeed on the next try).

import { randomUUID } from "node:crypto";
import { access, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

const STAGING_INFIX = ".staging-";
const RETIRED_INFIX = ".retired-";

export async function pathExists(path: string): Promise<boolean> {
	try {
		await access(path);
		return true;
	} catch {
		return false;
	}
}

/** Sibling directory a replacement worktree is built in before it is promoted. */
export function buildSwapStagingPath(targetPath: string): string {
	return `${targetPath}${STAGING_INFIX}${randomUUID().slice(0, 8)}`;
}

export interface SwapStagedDirectoryOptions {
	stagingPath: string;
	targetPath: string;
	/** Runs once the previous tree is aside and before the staged tree is promoted. */
	beforePromote?: () => Promise<void>;
	/**
	 * Runs with the staged tree in place. Use it to re-point whatever bookkeeping refers to the
	 * target path (git's worktree registration). A throw puts the previous tree back, so a failed
	 * swap cannot lose it.
	 */
	finalize?: (targetPath: string) => Promise<void>;
}

/**
 * Rename `stagingPath` onto `targetPath`, keeping the previous target on disk until the caller's
 * `finalize` has verified the new one.
 */
export async function swapStagedDirectoryIntoPlace(options: SwapStagedDirectoryOptions): Promise<void> {
	const retiredPath = `${options.targetPath}${RETIRED_INFIX}${randomUUID().slice(0, 8)}`;
	const hadTarget = await pathExists(options.targetPath);
	if (hadTarget) {
		// Rename first: a reader keeps seeing the previous tree until the new one is complete.
		await rename(options.targetPath, retiredPath);
	}
	await options.beforePromote?.();
	try {
		await rename(options.stagingPath, options.targetPath);
	} catch (error) {
		if (hadTarget) {
			await rename(retiredPath, options.targetPath).catch(() => {});
		}
		throw error;
	}
	try {
		await options.finalize?.(options.targetPath);
	} catch (error) {
		// Park the new tree and put the previous one back. Whatever is left behind matches the
		// staging/retired shape, so `cleanupStaleSwapDirectories` collects it.
		await rename(options.targetPath, buildSwapStagingPath(options.targetPath)).catch(() => {});
		if (hadTarget) {
			await rename(retiredPath, options.targetPath).catch(() => {});
		}
		throw error;
	}
	if (hadTarget) {
		await rm(retiredPath, { recursive: true, force: true }).catch(() => {});
	}
}

/**
 * Remove staging/retired leftovers of an interrupted swap for this worktree path.
 *
 * Removing a staged directory orphans its git worktree registration, so the caller prunes
 * registrations afterwards.
 */
export async function cleanupStaleSwapDirectories(targetPath: string): Promise<void> {
	const parentPath = dirname(targetPath);
	const label = basename(targetPath);
	let entries: string[];
	try {
		entries = await readdir(parentPath);
	} catch {
		return;
	}
	const leftovers = entries.filter(
		(entry) => entry.startsWith(`${label}${STAGING_INFIX}`) || entry.startsWith(`${label}${RETIRED_INFIX}`),
	);
	await Promise.all(
		leftovers.map((entry) => rm(join(parentPath, entry), { recursive: true, force: true }).catch(() => {})),
	);
}
