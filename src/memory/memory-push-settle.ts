// Landing Kanban's own project-memory commits on origin without ever leaving the user's checkout
// in a state it cannot be read from.
//
// The landing used to move the checkout first and ask afterwards: `reset --soft origin/<branch>`
// then `commit --amend`, and only then the push. A rejected push - or the runtime dying in
// between - left the branch rewritten, the index describing a tree no ref pointed at (a landed
// commit showing up as staged reverts), and a fork against origin only a hand-run `reset --hard`
// repaired. A commit that was not ours could be rewritten by the same path, because the "origin's
// tip is a memory commit" decision came from a ref read before an LLM merge.
//
// So the order is inverted. `prepareMemoryLanding` decides and merges with no side effects at all;
// `applyMemoryLanding` re-reads origin, builds the commit in a temporary index, pushes it, and
// only once origin has accepted it moves the checkout onto it - one atomic `reset --hard`, gated on
// a checkout that is clean enough to move. Every refusal names its gate.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { runGit } from "../workspace/git-utils";
import { isMemoryOnlyPaths, readCommitChangedPaths } from "./memory-path-scope";
import { createMemoryCommit, MEMORY_RELATIVE_PATH, moveCheckoutToCommit } from "./memory-push-commit";
import type { MemoryOnlyPushResult, MemoryPushSkipReason } from "./memory-push-skip";
import { skippedMemoryPush } from "./memory-push-skip";
import { PROJECT_MEMORY_COMMIT_MESSAGE } from "./project-memory-commit";
import { mergeProjectMemoryContent } from "./project-memory-merge";

export { MEMORY_RELATIVE_PATH } from "./memory-push-commit";
export type { MemoryOnlyPushResult } from "./memory-push-skip";
export { skippedMemoryPush } from "./memory-push-skip";

/** Injectable so tests can merge without a model. */
export interface MemoryPushDeps {
	mergeMemory?: typeof mergeProjectMemoryContent;
}

/** Everything the landing will do, decided without touching the checkout. */
export interface MemoryLandingPlan {
	path: string;
	baseRef: string;
	remoteRef: string;
	/** The origin tip this plan was built from; the landing refuses if it moved. */
	remoteSha: string;
	/** `commit` pushes a new memory commit; `move-only` only moves the checkout onto origin. */
	action: "commit" | "move-only";
	/** The commit the new memory commit sits on. */
	parent: string;
	/** The commit whose tree the memory change is applied to. */
	base: string;
	/** True when the new commit replaces origin's own memory-only tip (lease-guarded). */
	fold: boolean;
	content: string;
}

export type MemoryLandingDecision =
	| { kind: "skip"; reason: MemoryPushSkipReason; error?: string }
	| { kind: "land"; plan: MemoryLandingPlan };

export type MemoryLandingOutcome = { kind: "origin-moved" } | { kind: "result"; result: MemoryOnlyPushResult };

export async function readBlob(path: string, ref: string, filePath: string): Promise<string | null> {
	const result = await runGit(path, ["show", `${ref}:${filePath}`]);
	return result.ok ? result.stdout : null;
}

async function resolveTopLevel(path: string): Promise<string | null> {
	const result = await runGit(path, ["rev-parse", "--show-toplevel"]);
	return result.ok && result.stdout ? result.stdout : null;
}

/**
 * The two memory versions the landing merges.
 *
 * "Ours" is the file as it stands in the checkout when there is one - the memory pass writes the
 * file before it commits it, so the working copy is the newest version - and HEAD's blob
 * otherwise. "Theirs" is origin's blob alone, so a stale local memory can never hide what another
 * task already landed. An origin that does not track the memory file yet has no version at all:
 * that is an empty "theirs", not a reason to refuse - a project whose first memory commit is
 * still local has to be able to push it.
 */
async function readMemoryVersions(
	path: string,
	topLevel: string,
	remoteSha: string,
): Promise<{ ours: string; theirs: string; base: string } | null> {
	const theirs = (await readBlob(path, remoteSha, MEMORY_RELATIVE_PATH)) ?? "";
	const worktreeFile = await readFile(join(topLevel, MEMORY_RELATIVE_PATH), "utf8").catch(() => null);
	const ours = worktreeFile ?? (await readBlob(path, "HEAD", MEMORY_RELATIVE_PATH));
	if (ours === null) {
		return null;
	}
	const mergeBase = await runGit(path, ["merge-base", remoteSha, "HEAD"]);
	const base =
		mergeBase.ok && mergeBase.stdout ? ((await readBlob(path, mergeBase.stdout, MEMORY_RELATIVE_PATH)) ?? "") : "";
	return { ours, theirs, base };
}

/** Whether the commit origin points at is Kanban's own memory commit, and can be replaced. */
async function canFoldIntoRemoteTip(path: string, remoteSha: string, squashAllowed: boolean): Promise<boolean> {
	if (!squashAllowed) {
		return false;
	}
	if (!(await runGit(path, ["rev-parse", "--verify", "--quiet", `${remoteSha}^`])).ok) {
		return false;
	}
	return isMemoryOnlyPaths(await readCommitChangedPaths(path, remoteSha));
}

export interface MemoryLandingRequest {
	path: string;
	baseRef: string;
	remoteRef: string;
	remoteSha: string;
	/** `memorySquashOnOrigin`: fold into origin's memory commit instead of adding another. */
	squashAllowed: boolean;
	/** True when both sides have a memory version, so the two have to be merged. */
	mergeNeeded: boolean;
}

function moveOnlyPlan(request: MemoryLandingRequest, content: string): MemoryLandingPlan {
	return {
		path: request.path,
		baseRef: request.baseRef,
		remoteRef: request.remoteRef,
		remoteSha: request.remoteSha,
		action: "move-only",
		parent: request.remoteSha,
		base: request.remoteSha,
		fold: false,
		content,
	};
}

/**
 * Decide what the landing will do. No side effects: the merge is a model call and origin may have
 * moved by the time the lock is taken, so nothing here reads or writes a ref.
 */
export async function prepareMemoryLanding(
	request: MemoryLandingRequest,
	deps: MemoryPushDeps = {},
): Promise<MemoryLandingDecision> {
	const topLevel = await resolveTopLevel(request.path);
	if (!topLevel) {
		return { kind: "skip", reason: "error", error: "Could not resolve the checkout's top level." };
	}
	const versions = await readMemoryVersions(request.path, topLevel, request.remoteSha);
	if (!versions) {
		return { kind: "skip", reason: "memory_missing" };
	}
	if (versions.ours.trim() === versions.theirs.trim()) {
		// Origin already carries this memory: nothing to commit, only the checkout to move.
		return { kind: "land", plan: moveOnlyPlan(request, versions.ours) };
	}

	let content = versions.ours;
	// A side with no version is not a version to merge against: taking ours verbatim keeps the
	// file byte-for-byte (a merge pass normalises it) and costs no model call.
	const bothHaveMemory = versions.theirs.trim().length > 0 && versions.ours.trim().length > 0;
	if (request.mergeNeeded && bothHaveMemory) {
		const merged = await (deps.mergeMemory ?? mergeProjectMemoryContent)({
			repoRoot: topLevel,
			...versions,
		});
		if (!merged.content.trim()) {
			return { kind: "skip", reason: "merge_empty", error: merged.error ?? "The merged memory was empty." };
		}
		content = merged.content;
		if (content.trim() === versions.theirs.trim()) {
			return { kind: "land", plan: moveOnlyPlan(request, content) };
		}
	}

	const fold = await canFoldIntoRemoteTip(request.path, request.remoteSha, request.squashAllowed);
	return {
		kind: "land",
		plan: {
			path: request.path,
			baseRef: request.baseRef,
			remoteRef: request.remoteRef,
			remoteSha: request.remoteSha,
			action: "commit",
			parent: fold ? `${request.remoteSha}^` : request.remoteSha,
			base: request.remoteSha,
			fold,
			content,
		},
	};
}

/**
 * Push the memory commit the plan describes and move the checkout onto it.
 *
 * The order is the whole point: origin first, the user's checkout last. Nothing local has changed
 * before the push succeeds, so a rejected push, a lease that no longer holds, a refused commit or
 * a runtime that dies mid-way all leave the checkout exactly as it was found.
 */
export async function applyMemoryLanding(plan: MemoryLandingPlan): Promise<MemoryLandingOutcome> {
	const current = await runGit(plan.path, ["rev-parse", "--verify", "--quiet", plan.remoteRef]);
	if (!current.ok || current.stdout !== plan.remoteSha) {
		// Origin moved while the merge ran: the caller re-decides once against the new tip.
		return { kind: "origin-moved" };
	}

	let commit = plan.remoteSha;
	if (plan.action === "commit") {
		const created = await createMemoryCommit({
			path: plan.path,
			parent: plan.parent,
			base: plan.base,
			memoryPath: MEMORY_RELATIVE_PATH,
			content: plan.content,
			message: PROJECT_MEMORY_COMMIT_MESSAGE,
		});
		if (!created.ok) {
			return { kind: "result", result: skippedMemoryPush(plan.baseRef, "commit_failed", created.error) };
		}
		commit = created.commit;
		const push = await runGit(plan.path, [
			"push",
			...(plan.fold ? [`--force-with-lease=refs/heads/${plan.baseRef}:${plan.remoteSha}`] : []),
			"origin",
			`${commit}:refs/heads/${plan.baseRef}`,
		]);
		if (!push.ok) {
			return {
				kind: "result",
				result: skippedMemoryPush(
					plan.baseRef,
					"push_rejected",
					push.stderr || push.output || `Pushing memory to ${plan.remoteRef} was rejected.`,
				),
			};
		}
	}

	const moved = await moveCheckoutToCommit({ path: plan.path, baseRef: plan.baseRef, commit });
	const pushed = plan.action === "commit";
	return {
		kind: "result",
		result: {
			pushed,
			settled: moved.ok,
			squashed: plan.fold,
			baseRef: plan.baseRef,
			commit,
			error: null,
			skipped: moved.ok ? null : moved.reason,
		},
	};
}
