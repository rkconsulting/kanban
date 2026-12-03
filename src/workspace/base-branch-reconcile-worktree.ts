// Agent-assisted conflict resolution, part 1: start the rebase in a throwaway
// worktree so an agent can resolve the conflicts somewhere that is NOT the user's
// checkout.
//
// The contract the prompt relies on:
//   - the worktree is detached at the local branch tip and is being rebased onto
//     origin/<baseRef>; the branch ref itself is never moved here;
//   - the agent only ever writes inside that path;
//   - landing the result is a separate, verified step
//     (`base-branch-reconcile-land.ts`).

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import type { RuntimeBranchReconcileWorktreePrepareResponse } from "../core/api-contract";
import { readInProgressGitOperation } from "./base-branch-reconcile";
import { landBranchReconcileWorktree } from "./base-branch-reconcile-land";
import { findBranchCheckoutPath, readAheadBehind } from "./base-branch-sync-git";
import { runGit } from "./git-utils";

/** Kanban-owned scratch area, outside the repo so it can never be committed. */
const RECONCILE_WORKTREE_ROOT = join(homedir(), ".cline", "kanban", "reconcile-worktrees");

/** True only for paths this module created, so a hostile path cannot be removed. */
export function isReconcileWorktreePath(candidate: string): boolean {
	const normalized = resolve(candidate.trim());
	return normalized.startsWith(`${resolve(RECONCILE_WORKTREE_ROOT)}/`);
}

/**
 * Create the scratch worktree at the local branch tip and start the rebase.
 *
 * A rebase that completes without conflicts is landed immediately, so the caller
 * only ever has to deal with the conflicted case.
 */
export async function prepareBranchReconcileWorktree(options: {
	repoPath: string;
	baseRef: string;
}): Promise<RuntimeBranchReconcileWorktreePrepareResponse> {
	const repoPath = options.repoPath.trim();
	const baseRef = options.baseRef.trim();
	if (!repoPath || !baseRef) {
		return {
			ok: false,
			baseRef,
			worktreePath: null,
			conflictFiles: [],
			message: "A repository path and a branch are required.",
			error: "Invalid reconcile request.",
		};
	}

	const checkoutPath = await findBranchCheckoutPath({ repoPath, baseRef, excludePath: null });
	if (!checkoutPath) {
		return {
			ok: false,
			baseRef,
			worktreePath: null,
			conflictFiles: [],
			message: `${baseRef} is not checked out locally, so there is nothing to reconcile.`,
		};
	}

	const inProgress = await readInProgressGitOperation(checkoutPath);
	if (inProgress) {
		return {
			ok: false,
			baseRef,
			worktreePath: null,
			conflictFiles: [],
			message: `${baseRef} has a ${inProgress} in progress. Finish or abort it first.`,
		};
	}

	const remoteRef = `origin/${baseRef}`;
	const fetchResult = await runGit(checkoutPath, ["fetch", "origin", baseRef]);
	if (!fetchResult.ok) {
		return {
			ok: false,
			baseRef,
			worktreePath: null,
			conflictFiles: [],
			message: `Could not fetch ${baseRef} from origin.`,
			...(fetchResult.error ? { error: fetchResult.error } : {}),
		};
	}

	const counts = await readAheadBehind(checkoutPath, remoteRef);
	if (!counts || counts.ahead === 0 || counts.behind === 0) {
		return {
			ok: false,
			baseRef,
			worktreePath: null,
			conflictFiles: [],
			message: `${baseRef} is not diverged, so there is nothing to resolve.`,
		};
	}

	const worktreePath = join(RECONCILE_WORKTREE_ROOT, `reconcile-${randomUUID().slice(0, 8)}`);
	const addResult = await runGit(checkoutPath, ["worktree", "add", "--detach", worktreePath, `refs/heads/${baseRef}`]);
	if (!addResult.ok) {
		return {
			ok: false,
			baseRef,
			worktreePath: null,
			conflictFiles: [],
			message: `Could not create a scratch worktree for ${baseRef}.`,
			...(addResult.error ? { error: addResult.error } : {}),
		};
	}

	const rebase = await runGit(worktreePath, ["rebase", remoteRef]);
	if (rebase.ok) {
		const landed = await landBranchReconcileWorktree({ repoPath, baseRef, worktreePath });
		return {
			ok: landed.ok,
			baseRef,
			worktreePath: null,
			conflictFiles: [],
			message: landed.ok
				? `Rebased ${counts.ahead} local commit(s) onto ${remoteRef} with no conflicts.`
				: landed.message,
			...(landed.error ? { error: landed.error } : {}),
		};
	}

	const conflicts = await runGit(worktreePath, ["diff", "--name-only", "--diff-filter=U"]);
	const conflictFiles = conflicts.ok ? conflicts.stdout.split("\n").filter((line) => line.trim().length > 0) : [];
	return {
		ok: false,
		baseRef,
		worktreePath,
		conflictFiles,
		message:
			conflictFiles.length > 0
				? `${conflictFiles.length} file(s) conflict when rebasing onto ${remoteRef}.`
				: `The rebase onto ${remoteRef} stopped and needs a manual look.`,
		...(rebase.error ? { error: rebase.error } : {}),
	};
}

/** Delete a scratch worktree, whether it holds a paused rebase or a clean result. */
export async function removeReconcileWorktree(options: {
	repoPath: string;
	baseRef: string;
	worktreePath: string;
}): Promise<{ ok: boolean; error?: string }> {
	if (!isReconcileWorktreePath(options.worktreePath)) {
		return { ok: false, error: "Refusing to remove a path Kanban did not create." };
	}
	const checkoutPath =
		(await findBranchCheckoutPath({ repoPath: options.repoPath, baseRef: options.baseRef, excludePath: null })) ??
		options.repoPath;
	await runGit(checkoutPath, ["rebase", "--abort"]);
	const removeResult = await runGit(checkoutPath, ["worktree", "remove", "--force", options.worktreePath]);
	await runGit(checkoutPath, ["worktree", "prune"]);
	if (existsSync(options.worktreePath)) {
		await rm(options.worktreePath, { recursive: true, force: true }).catch(() => undefined);
	}
	return removeResult.ok
		? { ok: true }
		: { ok: !existsSync(options.worktreePath), ...(removeResult.error ? { error: removeResult.error } : {}) };
}
