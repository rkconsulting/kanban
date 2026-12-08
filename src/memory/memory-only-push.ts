// Land Kanban's own memory commits so they stop being a local divergence.
//
// The project-memory pass commits `.kanban/memory.md` in the user's checkout, which leaves
// the checkout permanently one commit ahead of origin. Every other push to the branch then
// turns that into a divergence the user has to resolve by hand, and the memory file is the
// one file both sides edited - the "reconcile does not work" report.
//
// So memory commits are pushed too, under a hard gate: only when the local commits are all
// Kanban's, and only a fast-forward. When origin's tip is *also* a memory-only commit there
// is no fast-forward that leaves a single memory commit behind, so the two are squashed by
// amending that commit and pushing it with `--force-with-lease` against the exact commit
// this run fetched - a concurrent push aborts the squash instead of overwriting it.
import { loadGlobalRuntimeConfig } from "../config/runtime-config";
import { runGit } from "../workspace/git-utils";
import { isMemoryOnlyAhead, isMemoryOnlyPaths, readCommitChangedPaths } from "./memory-path-scope";
import { PROJECT_MEMORY_COMMIT_MESSAGE } from "./project-memory-commit";
import { mergeProjectMemoryContent } from "./project-memory-merge";
import { saveProjectMemoryContent } from "./project-memory-store";

const MEMORY_RELATIVE_PATH = ".kanban/memory.md";

export interface MemoryOnlyPushDeps {
	/** Injectable so tests can merge without a model. */
	mergeMemory?: typeof mergeProjectMemoryContent;
}

export interface MemoryOnlyPushResult {
	pushed: boolean;
	/** True when the local memory was folded into origin's memory-only commit. */
	squashed: boolean;
	baseRef: string | null;
	commit: string | null;
	error: string | null;
}

function skipped(baseRef: string | null, error: string | null = null): MemoryOnlyPushResult {
	return { pushed: false, squashed: false, baseRef, commit: null, error };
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

async function readBlob(path: string, ref: string, filePath: string): Promise<string | null> {
	const result = await runGit(path, ["show", `${ref}:${filePath}`]);
	return result.ok ? result.stdout : null;
}

/**
 * Push memory-only commits. Never throws; every refusal reports why so the caller can put
 * it on the memory job response.
 */
export async function pushMemoryOnlyCommits(
	options: { path: string },
	deps: MemoryOnlyPushDeps = {},
): Promise<MemoryOnlyPushResult> {
	try {
		const baseRef = await resolveBaseRef(options.path);
		if (!baseRef) {
			return skipped(null);
		}
		const unmerged = await runGit(options.path, ["ls-files", "--unmerged"]);
		if (!unmerged.ok || unmerged.stdout.length > 0) {
			// A half-resolved conflict is not a state to push from.
			return skipped(baseRef);
		}
		const remoteRef = `origin/${baseRef}`;
		if (!(await runGit(options.path, ["fetch", "origin", baseRef])).ok) {
			return skipped(baseRef);
		}
		const remoteSha = await runGit(options.path, ["rev-parse", "--verify", remoteRef]);
		if (!remoteSha.ok || !remoteSha.stdout) {
			return skipped(baseRef);
		}
		if (!(await isMemoryOnlyAhead(options.path, remoteRef))) {
			// The user has work of their own in the ahead set: leave it to them.
			return skipped(baseRef);
		}

		const config = await loadGlobalRuntimeConfig().catch(() => null);
		const squashAllowed = config?.memorySquashOnOrigin ?? true;
		const remoteTipPaths = await readCommitChangedPaths(options.path, remoteRef);
		if (squashAllowed && isMemoryOnlyPaths(remoteTipPaths)) {
			return await squashIntoRemoteMemoryCommit(options.path, baseRef, remoteRef, remoteSha.stdout.trim(), deps);
		}

		const push = await runGit(options.path, ["push", "origin", `HEAD:refs/heads/${baseRef}`]);
		if (!push.ok) {
			return skipped(baseRef, push.stderr || push.output || `Pushing memory to ${baseRef} failed.`);
		}
		const head = await runGit(options.path, ["rev-parse", "HEAD"]);
		return {
			pushed: true,
			squashed: false,
			baseRef,
			commit: head.ok ? head.stdout : null,
			error: null,
		};
	} catch (error) {
		return skipped(null, error instanceof Error ? error.message : String(error));
	}
}

/**
 * Fold the local memory commit into origin's memory-only commit.
 *
 * Both sides rewrote the same file, so the content is merged first (model-backed, with a
 * deterministic union as the fallback) and written to the working tree. `reset --soft`
 * then re-points HEAD at origin's commit without touching any file, the path-limited
 * amend rewrites only the memory blob inside it (other staged work stays staged), and the
 * lease pins the push to the commit this run fetched, so a concurrent push aborts the
 * squash instead of overwriting somebody else's work.
 */
async function squashIntoRemoteMemoryCommit(
	path: string,
	baseRef: string,
	remoteRef: string,
	remoteSha: string,
	deps: MemoryOnlyPushDeps,
): Promise<MemoryOnlyPushResult> {
	const topLevel = await runGit(path, ["rev-parse", "--show-toplevel"]);
	if (!topLevel.ok || !topLevel.stdout) {
		return skipped(baseRef);
	}
	const memoryPath = MEMORY_RELATIVE_PATH;
	const tracked = await runGit(path, ["ls-files", "--", memoryPath]);
	if (!tracked.ok || !tracked.stdout) {
		return skipped(baseRef);
	}
	// The file is about to be rewritten, so an uncommitted memory edit on top of it would
	// be lost. Leave that to the next pass instead.
	const dirty = await runGit(path, ["status", "--porcelain", "--", memoryPath]);
	if (!dirty.ok || dirty.stdout.length > 0) {
		return skipped(baseRef);
	}

	const ours = await readBlob(path, "HEAD", memoryPath);
	const theirs = await readBlob(path, remoteRef, memoryPath);
	if (ours === null || theirs === null) {
		return skipped(baseRef);
	}
	const mergeBase = await runGit(path, ["merge-base", remoteRef, "HEAD"]);
	const base = mergeBase.ok && mergeBase.stdout ? ((await readBlob(path, mergeBase.stdout, memoryPath)) ?? "") : "";

	const merge = deps.mergeMemory ?? mergeProjectMemoryContent;
	const merged = await merge({ repoRoot: topLevel.stdout, base, ours, theirs });
	if (!merged.content.trim()) {
		return skipped(baseRef, merged.error ?? "The merged memory was empty.");
	}
	await saveProjectMemoryContent(topLevel.stdout, merged.content);

	const reset = await runGit(path, ["reset", "--soft", remoteRef]);
	if (!reset.ok) {
		return skipped(baseRef, reset.stderr || reset.output || "Could not prepare the memory squash.");
	}
	const staged = await runGit(path, ["add", "--", memoryPath]);
	if (!staged.ok) {
		return skipped(baseRef, staged.stderr || staged.output || "Could not stage the merged memory.");
	}
	const amend = await runGit(path, [
		"commit",
		"--amend",
		"--no-verify",
		"-m",
		PROJECT_MEMORY_COMMIT_MESSAGE,
		"--",
		memoryPath,
	]);
	if (!amend.ok) {
		return skipped(baseRef, amend.stderr || amend.output || "Could not squash the memory commit.");
	}
	const head = await runGit(path, ["rev-parse", "HEAD"]);
	const push = await runGit(path, [
		"push",
		`--force-with-lease=refs/heads/${baseRef}:${remoteSha}`,
		"origin",
		`HEAD:refs/heads/${baseRef}`,
	]);
	if (!push.ok) {
		return skipped(baseRef, push.stderr || push.output || `Squashing memory onto ${baseRef} was rejected.`);
	}
	return {
		pushed: true,
		squashed: true,
		baseRef,
		commit: head.ok ? head.stdout : null,
		error: null,
	};
}
