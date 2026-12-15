// The two memory landings that are not a plain fast-forward push.
//
//   * Behind and ahead. A memory pass commits while a task land pushes the same branch, so the
//     memory push loses the race and from then on every push is rejected as non-fast-forward.
//     The ahead set is Kanban's own (the caller gated it), so the checkout is put on origin with
//     `reset --keep` - git aborts instead of overwriting an uncommitted edit - the two memory
//     versions are merged, and the result is committed on top of origin and pushed. History stays
//     linear and the dropped local commit's content survives in the new one.
//
//   * Ahead only, and origin's tip is itself a memory-only commit. There is no fast-forward that
//     leaves a single memory commit, so the two are squashed by amending that commit and pushing
//     it with `--force-with-lease` against the exact commit this run fetched: a concurrent push
//     aborts the squash instead of overwriting it.
import { createGitProcessEnv } from "../core/git-process-env";
import { runGit } from "../workspace/git-utils";
import { isMemoryOnlyPaths, readAheadChangedPaths, readCommitChangedPaths } from "./memory-path-scope";
import { PROJECT_MEMORY_COMMIT_MESSAGE, runCommitWithIndexLockRetry } from "./project-memory-commit";
import { mergeProjectMemoryContent } from "./project-memory-merge";
import { saveProjectMemoryContent } from "./project-memory-store";

export const MEMORY_RELATIVE_PATH = ".kanban/memory.md";

// A rebase/reset must never wait for an editor or a credential prompt: it runs in the runtime.
const NON_INTERACTIVE_ENV = createGitProcessEnv({ GIT_EDITOR: "true", GIT_TERMINAL_PROMPT: "0" });

export interface MemoryOnlyPushResult {
	pushed: boolean;
	/** True when a behind-and-ahead checkout was integrated so its memory could be pushed. */
	settled: boolean;
	/** True when the local memory was folded into origin's memory-only commit. */
	squashed: boolean;
	baseRef: string | null;
	commit: string | null;
	error: string | null;
}

/** Injectable so tests can merge without a model. */
export interface MemoryPushDeps {
	mergeMemory?: typeof mergeProjectMemoryContent;
}

/** Nothing was done: either there was nothing to push, or the checkout was not in a state to move. */
export function skippedMemoryPush(baseRef: string | null, error: string | null = null): MemoryOnlyPushResult {
	return { pushed: false, settled: false, squashed: false, baseRef, commit: null, error };
}

export async function readBlob(path: string, ref: string, filePath: string): Promise<string | null> {
	const result = await runGit(path, ["show", `${ref}:${filePath}`]);
	return result.ok ? result.stdout : null;
}

async function resolveTopLevel(path: string): Promise<string | null> {
	const result = await runGit(path, ["rev-parse", "--show-toplevel"]);
	return result.ok && result.stdout ? result.stdout : null;
}

/** Read both memory versions and the one they diverged from. Null when either side is missing. */
async function readMemoryVersions(
	path: string,
	remoteRef: string,
): Promise<{ ours: string; theirs: string; base: string } | null> {
	const ours = await readBlob(path, "HEAD", MEMORY_RELATIVE_PATH);
	const theirs = await readBlob(path, remoteRef, MEMORY_RELATIVE_PATH);
	if (ours === null || theirs === null) {
		return null;
	}
	const mergeBase = await runGit(path, ["merge-base", remoteRef, "HEAD"]);
	const base =
		mergeBase.ok && mergeBase.stdout ? ((await readBlob(path, mergeBase.stdout, MEMORY_RELATIVE_PATH)) ?? "") : "";
	return { ours, theirs, base };
}

export interface MemoryDivergenceOptions {
	path: string;
	baseRef: string;
	remoteRef: string;
	/** The origin tip this run fetched. */
	remoteSha: string;
	/** `memorySquashOnOrigin`: fold into origin's memory commit instead of adding another. */
	squashAllowed: boolean;
}

/**
 * Integrate a memory-only ahead set onto origin, then push it.
 *
 * Gates first, and computes the merged memory before touching anything: a merge that fails leaves
 * the checkout exactly as it was found.
 */
export async function settleDivergedMemory(
	options: MemoryDivergenceOptions,
	deps: MemoryPushDeps = {},
): Promise<MemoryOnlyPushResult> {
	const topLevel = await resolveTopLevel(options.path);
	if (!topLevel) {
		return skippedMemoryPush(options.baseRef);
	}
	// The branch move below drops the local commits, so their content has to be the memory file
	// and nothing else - anything more would have to be re-applied, which is not this routine's job.
	const aheadPaths = await readAheadChangedPaths(options.path, options.remoteRef);
	if (aheadPaths.length === 0 || aheadPaths.some((entry) => entry !== MEMORY_RELATIVE_PATH)) {
		return skippedMemoryPush(options.baseRef);
	}
	// A staged change would be swept into Kanban's commit, and a dirty memory file would be
	// overwritten by the merge. Both mean "leave it to the next pass".
	const staged = await runGit(options.path, ["diff", "--cached", "--quiet"]);
	if (!staged.ok) {
		return skippedMemoryPush(options.baseRef);
	}
	const dirty = await runGit(options.path, ["status", "--porcelain", "--", MEMORY_RELATIVE_PATH]);
	if (!dirty.ok || dirty.stdout.length > 0) {
		return skippedMemoryPush(options.baseRef);
	}

	const versions = await readMemoryVersions(options.path, options.remoteRef);
	if (!versions) {
		return skippedMemoryPush(options.baseRef);
	}
	const merge = deps.mergeMemory ?? mergeProjectMemoryContent;
	const merged = await merge({ repoRoot: topLevel, ...versions });
	if (!merged.content.trim()) {
		return skippedMemoryPush(options.baseRef, merged.error ?? "The merged memory was empty.");
	}

	const moved = await runGit(options.path, ["reset", "--keep", options.remoteRef], { env: NON_INTERACTIVE_ENV });
	if (!moved.ok) {
		// A local edit origin's commits would overwrite: git refused without writing anything.
		return skippedMemoryPush(options.baseRef);
	}
	await saveProjectMemoryContent(topLevel, merged.content);
	if (!(await runGit(options.path, ["add", "--", MEMORY_RELATIVE_PATH])).ok) {
		return skippedMemoryPush(options.baseRef, "Could not stage the merged project memory.");
	}
	const unchanged = await runGit(options.path, ["diff", "--cached", "--quiet", "--", MEMORY_RELATIVE_PATH]);
	if (unchanged.ok) {
		// Origin already carries this memory: the checkout now sits on it, so there is nothing
		// to commit and nothing to push.
		return {
			pushed: false,
			settled: true,
			squashed: false,
			baseRef: options.baseRef,
			commit: options.remoteSha,
			error: null,
		};
	}

	const squash =
		options.squashAllowed && isMemoryOnlyPaths(await readCommitChangedPaths(options.path, options.remoteRef));
	const commit = await runCommitWithIndexLockRetry(options.path, [
		"commit",
		...(squash ? ["--amend"] : []),
		"--no-verify",
		"-m",
		PROJECT_MEMORY_COMMIT_MESSAGE,
		"--",
		MEMORY_RELATIVE_PATH,
	]);
	if (!commit.ok) {
		return skippedMemoryPush(
			options.baseRef,
			commit.stderr || commit.output || "Could not commit the merged project memory.",
		);
	}
	const push = await runGit(options.path, [
		"push",
		...(squash ? [`--force-with-lease=refs/heads/${options.baseRef}:${options.remoteSha}`] : []),
		"origin",
		`HEAD:refs/heads/${options.baseRef}`,
	]);
	if (!push.ok) {
		return skippedMemoryPush(
			options.baseRef,
			push.stderr || push.output || `Pushing memory to ${options.baseRef} failed.`,
		);
	}
	const head = await runGit(options.path, ["rev-parse", "HEAD"]);
	return {
		pushed: true,
		settled: true,
		squashed: squash,
		baseRef: options.baseRef,
		commit: head.ok ? head.stdout : null,
		error: null,
	};
}

/** Fold the local memory commit into origin's memory-only commit, then push it under a lease. */
export async function squashIntoRemoteMemoryCommit(
	options: Omit<MemoryDivergenceOptions, "squashAllowed">,
	deps: MemoryPushDeps = {},
): Promise<MemoryOnlyPushResult> {
	const topLevel = await resolveTopLevel(options.path);
	if (!topLevel) {
		return skippedMemoryPush(options.baseRef);
	}
	const tracked = await runGit(options.path, ["ls-files", "--", MEMORY_RELATIVE_PATH]);
	if (!tracked.ok || !tracked.stdout) {
		return skippedMemoryPush(options.baseRef);
	}
	// The file is about to be rewritten, so an uncommitted memory edit on top of it would be
	// lost. Leave that to the next pass instead.
	const dirty = await runGit(options.path, ["status", "--porcelain", "--", MEMORY_RELATIVE_PATH]);
	if (!dirty.ok || dirty.stdout.length > 0) {
		return skippedMemoryPush(options.baseRef);
	}

	const versions = await readMemoryVersions(options.path, options.remoteRef);
	if (!versions) {
		return skippedMemoryPush(options.baseRef);
	}
	const merge = deps.mergeMemory ?? mergeProjectMemoryContent;
	const merged = await merge({ repoRoot: topLevel, ...versions });
	if (!merged.content.trim()) {
		return skippedMemoryPush(options.baseRef, merged.error ?? "The merged memory was empty.");
	}
	await saveProjectMemoryContent(topLevel, merged.content);

	const reset = await runGit(options.path, ["reset", "--soft", options.remoteRef]);
	if (!reset.ok) {
		return skippedMemoryPush(options.baseRef, reset.stderr || reset.output || "Could not prepare the memory squash.");
	}
	if (!(await runGit(options.path, ["add", "--", MEMORY_RELATIVE_PATH])).ok) {
		return skippedMemoryPush(options.baseRef, "Could not stage the merged memory.");
	}
	const amend = await runCommitWithIndexLockRetry(options.path, [
		"commit",
		"--amend",
		"--no-verify",
		"-m",
		PROJECT_MEMORY_COMMIT_MESSAGE,
		"--",
		MEMORY_RELATIVE_PATH,
	]);
	if (!amend.ok) {
		return skippedMemoryPush(options.baseRef, amend.stderr || amend.output || "Could not squash the memory commit.");
	}
	const head = await runGit(options.path, ["rev-parse", "HEAD"]);
	const push = await runGit(options.path, [
		"push",
		`--force-with-lease=refs/heads/${options.baseRef}:${options.remoteSha}`,
		"origin",
		`HEAD:refs/heads/${options.baseRef}`,
	]);
	if (!push.ok) {
		return skippedMemoryPush(
			options.baseRef,
			push.stderr || push.output || `Squashing memory onto ${options.baseRef} was rejected.`,
		);
	}
	return {
		pushed: true,
		settled: false,
		squashed: true,
		baseRef: options.baseRef,
		commit: head.ok ? head.stdout : null,
		error: null,
	};
}
