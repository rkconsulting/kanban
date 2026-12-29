// Carry the local project memory through a branch move instead of stashing it into a
// conflict.
//
// `.kanban/memory.md` is written by a background pass and committed for the user, so the
// checkout routinely holds an uncommitted (or untracked) memory edit at the exact moment
// Kanban wants to fast-forward the branch - and the incoming commits routinely rewrite the
// same file. The stash ladder cannot help: it re-applies the user's edits on top of a
// different version of the file, and `git stash push --include-untracked` does not even see
// an ignored memory file.
//
// So the memory file is taken out of the way by hand: read it, make the working tree clean
// for that one path, let git move the branch, then merge the local version with the
// incoming one and commit the result. The user's other edits are never touched.
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { pushMemoryOnlyCommits } from "../memory/memory-only-push";
import { commitProjectMemory } from "../memory/project-memory-commit";
import { mergeProjectMemoryContent } from "../memory/project-memory-merge";
import { saveProjectMemoryContent } from "../memory/project-memory-store";
import { runGit } from "./git-utils";

export const PROJECT_MEMORY_RELATIVE_PATH = ".kanban/memory.md";

/** Injectable so a test can merge and settle without a model or a remote. */
export interface MemoryCarryDeps {
	mergeMemory?: typeof mergeProjectMemoryContent;
	commitMemory?: typeof commitProjectMemory;
	pushMemory?: typeof pushMemoryOnlyCommits;
}

export interface MemoryCarryOutcome {
	/** True when the local memory was pending and had to be carried across the move. */
	carried: boolean;
	/** True when the incoming branch had rewritten memory and the two were merged. */
	merged: boolean;
	/** True when the merged memory was committed again, so the checkout ends clean. */
	committed: boolean;
	/** True when Kanban pushed the memory-only commit it just created. */
	pushed: boolean;
	message: string | null;
}

interface PendingMemory {
	checkoutPath: string;
	/** Content as it was in the working tree before the move. */
	content: string;
	/** Content of the commit the local edit was based on. */
	base: string;
	tracked: boolean;
}

async function resolveTopLevel(path: string): Promise<string | null> {
	const result = await runGit(path, ["rev-parse", "--show-toplevel"]);
	return result.ok && result.stdout ? result.stdout : null;
}

async function readCheckedInMemory(topLevel: string, ref: string): Promise<string> {
	const result = await runGit(topLevel, ["show", `${ref}:${PROJECT_MEMORY_RELATIVE_PATH}`]);
	return result.ok ? result.stdout : "";
}

/**
 * Read the local memory and make the working tree clean for that one path. Returns null when
 * there is nothing pending, which is the common case and costs two git reads.
 */
async function takePendingMemory(checkoutPath: string): Promise<PendingMemory | null> {
	const topLevel = await resolveTopLevel(checkoutPath);
	if (!topLevel) {
		return null;
	}
	const absolutePath = join(topLevel, PROJECT_MEMORY_RELATIVE_PATH);
	const content = await readFile(absolutePath, "utf8").catch(() => null);
	if (content === null) {
		return null;
	}
	const status = await runGit(topLevel, ["status", "--porcelain", "--", PROJECT_MEMORY_RELATIVE_PATH]);
	if (!status.ok || status.stdout.length === 0) {
		return null;
	}
	const trackedResult = await runGit(topLevel, ["ls-files", "--", PROJECT_MEMORY_RELATIVE_PATH]);
	const tracked = trackedResult.ok && trackedResult.stdout.length > 0;
	const base = tracked ? await readCheckedInMemory(topLevel, "HEAD") : "";

	// Clear the path without losing the content: restore the committed version for a tracked
	// file, remove an untracked one (ignored files are invisible to `git stash`).
	if (tracked) {
		await runGit(topLevel, ["checkout", "--", PROJECT_MEMORY_RELATIVE_PATH]);
	} else {
		await rm(absolutePath, { force: true });
	}
	return { checkoutPath: topLevel, content, base, tracked };
}

/** Merge the carried memory with whatever the branch move brought in, then commit it. */
async function restorePendingMemory(
	pending: PendingMemory,
	moved: boolean,
	deps: MemoryCarryDeps,
): Promise<MemoryCarryOutcome> {
	const outcome: MemoryCarryOutcome = {
		carried: true,
		merged: false,
		committed: false,
		pushed: false,
		message: null,
	};
	const incoming = moved ? await readCheckedInMemory(pending.checkoutPath, "HEAD") : "";
	if (!moved || incoming.trim() === pending.content.trim()) {
		// Nothing arrived that touched memory: the local version stands as it was.
		await saveProjectMemoryContent(pending.checkoutPath, pending.content);
		return outcome;
	}

	const merged = await (deps.mergeMemory ?? mergeProjectMemoryContent)({
		repoRoot: pending.checkoutPath,
		base: pending.base,
		ours: pending.content,
		theirs: incoming,
	});
	outcome.merged = true;
	await saveProjectMemoryContent(pending.checkoutPath, merged.content);
	if (merged.error) {
		outcome.message = `Memory was merged, but the merge reported: ${merged.error}`;
	}

	const commit = await (deps.commitMemory ?? commitProjectMemory)(pending.checkoutPath, { lock: false });
	outcome.committed = commit.committed;
	if (commit.committed) {
		// The reconcile/sync that called us already holds the base-branch sync lock.
		outcome.pushed = (
			await (deps.pushMemory ?? pushMemoryOnlyCommits)({ path: pending.checkoutPath, lock: false })
		).pushed;
	}
	return outcome;
}

/**
 * Run a branch-moving operation with the local memory carried across it.
 *
 * The operation sees a checkout whose memory path is clean, so a memory edit can never be
 * the reason it fails; afterwards the local memory is merged with what arrived and committed
 * so the checkout does not end up dirty either.
 */
export async function runWithMemoryCarried<T extends { ok: boolean }>(options: {
	checkoutPath: string;
	operation: () => Promise<T>;
	deps?: MemoryCarryDeps;
}): Promise<{ result: T; memory: MemoryCarryOutcome | null }> {
	const pending = await takePendingMemory(options.checkoutPath);
	const result = await options.operation();
	if (!pending) {
		return { result, memory: null };
	}
	return { result, memory: await restorePendingMemory(pending, result.ok, options.deps ?? {}) };
}

/** Sentence appended to a sync/reconcile message when memory had to be carried. */
export function describeMemoryCarry(memory: MemoryCarryOutcome | null): string {
	if (!memory) {
		return "";
	}
	if (!memory.merged) {
		return " Your uncommitted project memory was kept.";
	}
	const pushed = memory.pushed ? " and pushed" : "";
	const committed = memory.committed ? `committed${pushed}` : "left in the working tree";
	return ` Your project memory was merged with the incoming version and ${committed}.`;
}
