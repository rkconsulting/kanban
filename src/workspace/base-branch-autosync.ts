// The ladder that keeps a project's checkout in step with origin, decided runtime-side.
//
// A task land, and the browser's periodic "the checkout is behind" check, want exactly the same
// three steps: fast-forward the user's checkout of the base branch, let the sync settle Kanban's
// own project-memory commits, and rebase a divergence whose only local commits are those memory
// commits — that is Kanban's bookkeeping, not the user's work, and leaving it as a standing
// warning is what made the ⇅ control look broken.
//
// The ladder used to live in the browser (`use-base-branch-autosync`), which is why it only ever
// ran for the project the browser had open. A landed task in another project fast-forwarded that
// project's checkout from inside `task-land.ts` and nothing else could. Now the land runs this
// ladder, so a background project is kept current and a memory-only divergence there is settled
// without a browser.
//
// What it never does: touch commits the user wrote. A divergence that is not memory-only is
// reported, and reconciling it stays the explicit ⇅ action.
import type { RuntimeBaseBranchSyncOutcome, RuntimeBaseBranchSyncResponse } from "../core/api-contract";
import type { MemoryPushDeps } from "../memory/memory-push-settle";
import { reconcileBaseBranchDivergence } from "./base-branch-reconcile";
import { syncBaseBranchCheckout } from "./base-branch-sync";

export interface RunBaseBranchAutosyncInput {
	repoPath: string;
	baseRef: string;
	/** Task worktree to ignore, so a task never syncs its own checkout. */
	excludePath?: string | null;
	/** Opt-in: rebase any divergence instead of leaving it to the user. */
	autoRebaseDivergedBranch?: boolean;
	/** Kanban's own memory-only divergence. On unless explicitly disabled. */
	autoRebaseMemoryOnlyDivergence?: boolean;
	/** Injectable so tests settle memory without a model. */
	deps?: MemoryPushDeps;
}

export interface BaseBranchAutosyncResult {
	/** The last response of the ladder: the sync, or the reconcile that replaced it. */
	response: RuntimeBaseBranchSyncResponse;
	outcome: RuntimeBaseBranchSyncOutcome;
	/** True when the ladder rebased a memory-only divergence on its own. */
	reconciled: boolean;
	/**
	 * One sentence a caller can append to its own report (a land's message) when the ladder did
	 * something the user should know about, or `null` when there is nothing to say.
	 */
	detail: string | null;
}

export async function runBaseBranchAutosync(input: RunBaseBranchAutosyncInput): Promise<BaseBranchAutosyncResult> {
	const sync = await syncBaseBranchCheckout({
		repoPath: input.repoPath,
		baseRef: input.baseRef,
		excludePath: input.excludePath ?? null,
		...(input.deps ? { deps: input.deps } : {}),
	});
	if (sync.outcome !== "diverged") {
		return { response: sync, outcome: sync.outcome, reconciled: false, detail: null };
	}
	// Kanban's own memory could not be pushed and it has stopped retrying quietly. Rebasing the
	// checkout would only hide that: the commits are already Kanban's, and what is broken is the
	// push. Say so and leave the divergence to the user.
	if (sync.memoryOnly && sync.error) {
		return { response: sync, outcome: sync.outcome, reconciled: false, detail: sync.message };
	}
	const shouldReconcile =
		input.autoRebaseDivergedBranch === true || (input.autoRebaseMemoryOnlyDivergence !== false && sync.memoryOnly);
	if (!shouldReconcile) {
		return { response: sync, outcome: sync.outcome, reconciled: false, detail: null };
	}
	const reconciled = await reconcileBaseBranchDivergence({
		repoPath: input.repoPath,
		baseRef: input.baseRef,
		strategy: "rebase",
		excludePath: input.excludePath ?? null,
	});
	return {
		response: reconciled,
		outcome: reconciled.outcome,
		reconciled: reconciled.ok,
		detail: reconciled.ok ? `Rebased the local checkout of ${input.baseRef} onto origin.` : reconciled.message,
	};
}
