// Building the memory commit without touching the user's checkout, and moving the checkout onto it
// only after origin has accepted it.
//
// The previous landing moved first and asked afterwards: `git reset --soft origin/<branch>` and
// `git commit --amend` ran before the push, so a rejected push - or the runtime dying in between -
// left the branch rewritten, the index describing a tree no ref pointed at, and a fork against
// origin that only a hand-run `git reset --hard` repaired. Every memory commit is now assembled
// with a temporary index (`read-tree` -> `update-index` -> `write-tree` -> `commit-tree`, the same
// plumbing `turn-checkpoints.ts` uses), pushed, and only then followed by one atomic
// `git reset --hard` of a checkout Kanban has verified is clean enough to move.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createGitProcessEnv } from "../core/git-process-env";
import { runGit } from "../workspace/git-utils";
import { runGitWithIndexLockRetry } from "./project-memory-commit";

/** The only path in the user's checkout Kanban may overwrite while moving the branch. */
export const MEMORY_RELATIVE_PATH = ".kanban/memory.md";

// A commit must never wait for an editor or a credential prompt: it runs in the runtime.
const NON_INTERACTIVE_ENV = createGitProcessEnv({ GIT_EDITOR: "true", GIT_TERMINAL_PROMPT: "0" });

export interface CreateMemoryCommitRequest {
	path: string;
	/** The commit the new memory commit sits on. */
	parent: string;
	/** The commit whose tree the memory change is applied to. */
	base: string;
	/** Repository-relative path of the memory file. */
	memoryPath: string;
	content: string;
	message: string;
}

export type CreateMemoryCommitResult = { ok: true; commit: string } | { ok: false; error: string };

/**
 * Create a commit that differs from `base` in the memory file only, parented on `parent`.
 *
 * The user's index and worktree are never read or written: everything happens in a temporary
 * index file, so an `index.lock` held by Kanban's own status poll cannot collide with it.
 */
export async function createMemoryCommit(request: CreateMemoryCommitRequest): Promise<CreateMemoryCommitResult> {
	const tempDir = await mkdtemp(join(tmpdir(), "kanban-memory-commit-"));
	const tempIndexPath = join(tempDir, "index");
	const contentPath = join(tempDir, "memory.md");
	const env = { ...NON_INTERACTIVE_ENV, GIT_INDEX_FILE: tempIndexPath };
	try {
		await writeFile(contentPath, request.content, "utf8");
		const blob = await runGit(request.path, ["hash-object", "-w", "--", contentPath], { env });
		if (!blob.ok || !blob.stdout) {
			return { ok: false, error: blob.error ?? "Could not write the memory content to the object store." };
		}
		const tree = await runGit(request.path, ["read-tree", request.base], { env });
		if (!tree.ok) {
			return { ok: false, error: tree.error ?? `Could not read the tree of ${request.base}.` };
		}
		const staged = await runGit(
			request.path,
			["update-index", "--add", "--cacheinfo", `100644,${blob.stdout},${request.memoryPath}`],
			{ env },
		);
		if (!staged.ok) {
			return { ok: false, error: staged.error ?? "Could not stage the memory file in the temporary index." };
		}
		const written = await runGit(request.path, ["write-tree"], { env });
		if (!written.ok || !written.stdout) {
			return { ok: false, error: written.error ?? "Could not write the memory tree." };
		}
		const commit = await runGit(
			request.path,
			["commit-tree", written.stdout, "-p", request.parent, "-m", request.message],
			{ env },
		);
		if (!commit.ok || !commit.stdout) {
			return { ok: false, error: commit.error ?? "Could not create the memory commit." };
		}
		return { ok: true, commit: commit.stdout };
	} finally {
		await rm(tempDir, { recursive: true, force: true });
	}
}

export type CheckoutMoveRefusal = "checkout_not_on_branch" | "checkout_dirty" | "checkout_not_moved";

export type CheckoutMoveResult =
	| { ok: true; commit: string }
	| { ok: false; reason: CheckoutMoveRefusal; detail: string | null };

/** Repository-relative paths with a staged or unstaged change, untracked files excluded. */
export async function listChangedCheckoutPaths(path: string): Promise<string[] | null> {
	// Not trimmed: `runGit` trims stdout by default, which eats the leading space of the first
	// porcelain line (" M <path>") and shifts every path by one character.
	const status = await runGit(path, ["status", "--porcelain=v1", "--untracked-files=no", "--no-renames"], {
		trimStdout: false,
	});
	if (!status.ok) {
		return null;
	}
	return status.stdout
		.split("\n")
		.map((line) => line.slice(3).trim())
		.filter((entry) => entry.length > 0);
}

/**
 * Move the checkout onto a commit origin already has.
 *
 * Every gate here exists because a `reset --hard` over a dirty tree throws work away: the branch
 * must be the one checked out here, and the only dirty path allowed is the memory file - whose
 * content was merged into the commit being moved to. The move itself is one atomic step
 * (`reset --hard` moves the branch, the index and the worktree together), so a half-moved
 * checkout - the staged revert of a landed commit - cannot be produced.
 */
export async function moveCheckoutToCommit(options: {
	path: string;
	baseRef: string;
	commit: string;
	memoryPath?: string;
}): Promise<CheckoutMoveResult> {
	const memoryPath = options.memoryPath ?? MEMORY_RELATIVE_PATH;
	const branch = await runGit(options.path, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
	if (!branch.ok || branch.stdout !== options.baseRef) {
		return {
			ok: false,
			reason: "checkout_not_on_branch",
			detail: branch.ok && branch.stdout ? branch.stdout : null,
		};
	}
	const changed = await listChangedCheckoutPaths(options.path);
	if (changed === null) {
		return { ok: false, reason: "checkout_not_moved", detail: "Could not read the checkout status." };
	}
	const blocking = changed.filter((entry) => entry !== memoryPath);
	if (blocking.length > 0) {
		return {
			ok: false,
			reason: "checkout_dirty",
			detail: `${blocking.length} changed path(s), starting with ${blocking[0]}`,
		};
	}

	const moved = await runGitWithIndexLockRetry(options.path, ["reset", "--hard", options.commit], {
		env: NON_INTERACTIVE_ENV,
	});
	if (!moved.ok) {
		return {
			ok: false,
			reason: "checkout_not_moved",
			detail: moved.stderr || moved.output || "git reset --hard failed.",
		};
	}
	const head = await runGit(options.path, ["rev-parse", "HEAD"]);
	if (!head.ok || head.stdout !== options.commit) {
		return {
			ok: false,
			reason: "checkout_not_moved",
			detail: `HEAD is ${head.ok ? head.stdout : "unreadable"} instead of ${options.commit}.`,
		};
	}
	return { ok: true, commit: options.commit };
}
