// Land Kanban's own memory commits so they stop being a local divergence.
//
// The project-memory pass commits `.kanban/memory.md` in the user's checkout, which leaves the
// checkout permanently one commit ahead of origin. Every other push to the branch then turns that
// into a divergence the user has to resolve by hand, and the memory file is the one file both
// sides edited - the "reconcile does not work" report.
//
// So memory commits are pushed too, under a hard gate: only when every local commit ahead of
// origin is Kanban's, and never by rewriting anything the user wrote. This file is the decision
// ladder: fetch, decide, then take the lock and let `memory-push-settle` land it. The merge runs
// outside the lock on purpose - it is a model call, and holding a repo lock across one is what
// made a land report "Lock file is already being held" instead of fast-forwarding.
import { loadGlobalRuntimeConfig } from "../config/runtime-config";
import { isLockBusyError, lockedFileSystem } from "../fs/locked-file-system";
import { getSyncLock, readAheadBehind } from "../workspace/base-branch-sync-git";
import { runGit } from "../workspace/git-utils";
import { readAheadChangedPaths } from "./memory-path-scope";
import { listChangedCheckoutPaths, MEMORY_RELATIVE_PATH } from "./memory-push-commit";
import type { MemoryLandingPlan, MemoryOnlyPushResult, MemoryPushDeps } from "./memory-push-settle";
import { applyMemoryLanding, prepareMemoryLanding, skippedMemoryPush } from "./memory-push-settle";
import type { MemoryPushSkipReason } from "./memory-push-skip";

export type { MemoryOnlyPushResult } from "./memory-push-settle";

/** One re-decision when origin moves while the memory is being merged. */
const MAX_LANDING_ATTEMPTS = 2;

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

function parseCount(result: { ok: boolean; stdout: string }): number | null {
	if (!result.ok) {
		return null;
	}
	const parsed = Number.parseInt(result.stdout.trim(), 10);
	return Number.isFinite(parsed) ? parsed : null;
}

async function readAheadCount(path: string, remoteRef: string): Promise<number | null> {
	return parseCount(await runGit(path, ["rev-list", "--count", `${remoteRef}..HEAD`]));
}

/**
 * Whether the local commits origin does not have are nothing but the memory file.
 *
 * Stricter than `isMemoryOnlyAhead`, which accepts anything under `.kanban/`: the landing replaces
 * those commits with its own, so a local commit that also touched `.kanban/config.json` (or
 * anything else) would be work thrown away. Returns null when the gate passes.
 */
async function checkMemoryOnlyAhead(path: string, remoteRef: string): Promise<MemoryPushSkipReason | null> {
	const aheadCount = await readAheadCount(path, remoteRef);
	if (aheadCount === null) {
		return "no_remote";
	}
	if (aheadCount === 0) {
		return "nothing_ahead";
	}
	const paths = await readAheadChangedPaths(path, remoteRef);
	if (!paths.every((entry) => entry === MEMORY_RELATIVE_PATH)) {
		return "user_work_ahead";
	}
	return null;
}

type PreparedLanding =
	| { kind: "skip"; baseRef: string | null; reason: MemoryPushSkipReason; error: string | null }
	| { kind: "land"; plan: MemoryLandingPlan };

function skip(baseRef: string | null, reason: MemoryPushSkipReason, error: string | null = null): PreparedLanding {
	return { kind: "skip", baseRef, reason, error };
}

/**
 * Every gate that decides whether this checkout is Kanban's to move, each of them naming itself.
 * Runs with no lock held: the fetch, the counts and the model merge are all read-only for the
 * user's checkout, and the landing re-reads origin before it changes anything.
 */
async function prepareLanding(options: PushMemoryOnlyCommitsOptions, deps: MemoryPushDeps): Promise<PreparedLanding> {
	const path = options.path;
	const baseRef = await resolveBaseRef(path);
	if (!baseRef) {
		return skip(null, "no_base_ref");
	}
	const unmerged = await runGit(path, ["ls-files", "--unmerged"]);
	if (!unmerged.ok || unmerged.stdout.length > 0) {
		// A half-resolved conflict is not a state to push from.
		return skip(baseRef, "unmerged_index");
	}
	const remoteRef = `origin/${baseRef}`;
	// Cheap gate before the network: a checkout with nothing local ahead of the last fetch has
	// nothing to push, so the scheduler's tick costs one local read instead of a `fetch`.
	const aheadBefore = await checkMemoryOnlyAhead(path, remoteRef);
	if (aheadBefore) {
		return skip(baseRef, aheadBefore);
	}
	if (!(await runGit(path, ["fetch", "origin", baseRef])).ok) {
		return skip(baseRef, "fetch_failed");
	}
	const remoteSha = await runGit(path, ["rev-parse", "--verify", "--quiet", remoteRef]);
	if (!remoteSha.ok || !remoteSha.stdout) {
		return skip(baseRef, "no_remote");
	}
	// The fetch may have moved origin, so the range is re-read against what is actually there.
	const aheadAfter = await checkMemoryOnlyAhead(path, remoteRef);
	if (aheadAfter) {
		return skip(baseRef, aheadAfter);
	}
	// The landing finishes with a `reset --hard`, so the checkout must hold nothing but the memory
	// file: an uncommitted change of the user's is never Kanban's to overwrite.
	const changed = await listChangedCheckoutPaths(path);
	if (changed === null) {
		return skip(baseRef, "error", "Could not read the checkout status.");
	}
	if (changed.some((entry) => entry !== MEMORY_RELATIVE_PATH)) {
		return skip(baseRef, "user_changes_in_checkout");
	}
	return await decideLanding(path, baseRef, remoteRef, remoteSha.stdout, deps);
}

/** What the landing will do, once origin's tip is known. May call the model to merge memory. */
async function decideLanding(
	path: string,
	baseRef: string,
	remoteRef: string,
	remoteSha: string,
	deps: MemoryPushDeps,
): Promise<PreparedLanding> {
	const counts = await readAheadBehind(path, remoteRef);
	if (!counts) {
		return skip(baseRef, "fetch_failed");
	}
	const config = await loadGlobalRuntimeConfig().catch(() => null);
	const decision = await prepareMemoryLanding(
		{
			path,
			baseRef,
			remoteRef,
			remoteSha,
			squashAllowed: config?.memorySquashOnOrigin ?? true,
			// Both sides moved only when the checkout is behind: otherwise the local memory file is
			// the whole story and no merge is needed.
			mergeNeeded: counts.behind > 0,
		},
		deps,
	);
	if (decision.kind === "skip") {
		return skip(baseRef, decision.reason, decision.error ?? null);
	}
	return { kind: "land", plan: decision.plan };
}

async function withOptionalLock<T>(options: PushMemoryOnlyCommitsOptions, run: () => Promise<T>): Promise<T> {
	if (options.lock === false) {
		return await run();
	}
	const lock = await getSyncLock(options.path).catch(() => null);
	if (!lock) {
		return await run();
	}
	return await lockedFileSystem.withLock(lock, run);
}

/**
 * Push memory-only commits. Never throws; every refusal names the gate that made it, so the caller
 * can put it on the memory job or the branch sync instead of reporting a bare divergence.
 */
export async function pushMemoryOnlyCommits(
	options: PushMemoryOnlyCommitsOptions,
	deps: MemoryPushDeps = {},
): Promise<MemoryOnlyPushResult> {
	let baseRef: string | null = null;
	try {
		for (let attempt = 1; attempt <= MAX_LANDING_ATTEMPTS; attempt += 1) {
			const prepared = await prepareLanding(options, deps);
			if (prepared.kind === "skip") {
				return skippedMemoryPush(prepared.baseRef, prepared.reason, prepared.error);
			}
			baseRef = prepared.plan.baseRef;
			const outcome = await withOptionalLock(options, async () => await applyMemoryLanding(prepared.plan));
			if (outcome.kind === "origin-moved") {
				continue;
			}
			return outcome.result;
		}
		return skippedMemoryPush(baseRef, "origin_moved");
	} catch (error) {
		// A lock held by a land or another sync is transient: it says nothing about the checkout.
		if (isLockBusyError(error)) {
			return skippedMemoryPush(baseRef, "lock_busy");
		}
		return skippedMemoryPush(baseRef, "error", error instanceof Error ? error.message : String(error));
	}
}
