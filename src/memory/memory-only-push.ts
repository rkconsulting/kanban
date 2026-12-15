// Land Kanban's own memory commits so they stop being a local divergence.
//
// The project-memory pass commits `.kanban/memory.md` in the user's checkout, which leaves the
// checkout permanently one commit ahead of origin. Every other push to the branch then turns that
// into a divergence the user has to resolve by hand, and the memory file is the one file both
// sides edited - the "reconcile does not work" report.
//
// So memory commits are pushed too, under a hard gate: only when every local commit ahead of
// origin is Kanban's, and never by rewriting anything the user wrote. The landing itself lives in
// `memory-push-settle.ts`; this file is the decision ladder plus the locking.
import { loadGlobalRuntimeConfig } from "../config/runtime-config";
import { isLockBusyError, lockedFileSystem } from "../fs/locked-file-system";
import { getSyncLock, readAheadBehind } from "../workspace/base-branch-sync-git";
import { runGit } from "../workspace/git-utils";
import { isMemoryOnlyAhead, isMemoryOnlyPaths, readCommitChangedPaths } from "./memory-path-scope";
import type { MemoryOnlyPushResult, MemoryPushDeps } from "./memory-push-settle";
import { settleDivergedMemory, skippedMemoryPush, squashIntoRemoteMemoryCommit } from "./memory-push-settle";

export type { MemoryOnlyPushResult } from "./memory-push-settle";

export interface PushMemoryOnlyCommitsOptions {
	path: string;
	/**
	 * `false` for a caller that already holds the base-branch sync lock. A file lock is not
	 * reentrant, so the sync and the memory-carry paths must not take it again.
	 */
	lock?: boolean;
}

/** The branch this checkout tracks, preferring its configured upstream. */
async function resolveBaseRef(path: string): Promise<string | null> {
	const upstream = await runGit(path, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{upstream}"]);
	if (upstream.ok && upstream.stdout) {
		return upstream.stdout.trim().replace(/^[^/]+\//u, "");
	}
	const branch = await runGit(path, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	return branch.ok && branch.stdout ? branch.stdout.trim() : null;
}

/**
 * Push memory-only commits. Never throws; every refusal reports why so the caller can put it on
 * the memory job (or the branch sync) response.
 */
export async function pushMemoryOnlyCommits(
	options: PushMemoryOnlyCommitsOptions,
	deps: MemoryPushDeps = {},
): Promise<MemoryOnlyPushResult> {
	try {
		if (options.lock === false) {
			return await pushWithinLock(options, deps);
		}
		const lock = await getSyncLock(options.path).catch(() => null);
		if (!lock) {
			return await pushWithinLock(options, deps);
		}
		return await lockedFileSystem.withLock(lock, async () => await pushWithinLock(options, deps));
	} catch (error) {
		// A lock held by a land or another sync is transient: report nothing rather than a failure.
		if (isLockBusyError(error)) {
			return skippedMemoryPush(null);
		}
		return skippedMemoryPush(null, error instanceof Error ? error.message : String(error));
	}
}

async function pushWithinLock(
	options: PushMemoryOnlyCommitsOptions,
	deps: MemoryPushDeps,
): Promise<MemoryOnlyPushResult> {
	const baseRef = await resolveBaseRef(options.path);
	if (!baseRef) {
		return skippedMemoryPush(null);
	}
	const unmerged = await runGit(options.path, ["ls-files", "--unmerged"]);
	if (!unmerged.ok || unmerged.stdout.length > 0) {
		// A half-resolved conflict is not a state to push from.
		return skippedMemoryPush(baseRef);
	}
	const remoteRef = `origin/${baseRef}`;
	// Cheap gate before the network: a checkout with nothing local ahead of the last fetch has
	// nothing to push, so the scheduler's tick costs one local read instead of a `fetch`.
	if (!(await isMemoryOnlyAhead(options.path, remoteRef))) {
		// The user has work of their own in the ahead set (or nothing is ahead): leave it to them.
		return skippedMemoryPush(baseRef);
	}
	if (!(await runGit(options.path, ["fetch", "origin", baseRef])).ok) {
		return skippedMemoryPush(baseRef);
	}
	const remoteSha = await runGit(options.path, ["rev-parse", "--verify", remoteRef]);
	if (!remoteSha.ok || !remoteSha.stdout) {
		return skippedMemoryPush(baseRef);
	}
	// The fetch may have moved origin, so the range is re-read against what is actually there.
	if (!(await isMemoryOnlyAhead(options.path, remoteRef))) {
		return skippedMemoryPush(baseRef);
	}

	const config = await loadGlobalRuntimeConfig().catch(() => null);
	const squashAllowed = config?.memorySquashOnOrigin ?? true;
	const counts = await readAheadBehind(options.path, remoteRef);
	if (!counts) {
		return skippedMemoryPush(baseRef);
	}
	const landing = { path: options.path, baseRef, remoteRef, remoteSha: remoteSha.stdout };
	if (counts.behind > 0) {
		return await settleDivergedMemory({ ...landing, squashAllowed }, deps);
	}
	if (squashAllowed && isMemoryOnlyPaths(await readCommitChangedPaths(options.path, remoteRef))) {
		return await squashIntoRemoteMemoryCommit(landing, deps);
	}

	const push = await runGit(options.path, ["push", "origin", `HEAD:refs/heads/${baseRef}`]);
	if (!push.ok) {
		return skippedMemoryPush(baseRef, push.stderr || push.output || `Pushing memory to ${baseRef} failed.`);
	}
	const head = await runGit(options.path, ["rev-parse", "HEAD"]);
	return {
		pushed: true,
		settled: false,
		squashed: false,
		baseRef,
		commit: head.ok ? head.stdout : null,
		error: null,
	};
}
