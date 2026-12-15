// Keeps the local checkout of the current branch in step with origin.
//
// Task agents push straight to `origin/<base ref>`, so the user's own checkout
// drifts behind after every task commit. This runs the runtime-side
// `workspace.syncBaseBranch` once per (branch, behind count) signature; the runtime
// resolves it as a fast-forward only - it never rewrites local commits, and it
// reports instead of guessing when uncommitted work conflicts.
//
// A diverged branch is deliberately NOT a toast: it is a state that lasts until
// somebody acts, and the top bar shows a one-glyph control for it instead. Only a setting
// lets this hook reconcile on its own, and even then it only ever rebases.
//
// The one divergence Kanban may reconcile by default is its own: when every local commit
// origin does not have is a project-memory commit, the branch is only "diverged" because a
// background pass committed memory. That is not the user's work, and leaving it as a
// standing warning is what made the control look broken.
//
// It fires on project load with no branch known, because the home git summary only
// exists after a manual fetch. The runtime fills in the current branch itself.
import { useEffect, useRef } from "react";
import { showAppToast } from "@/components/app-toaster";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type { RuntimeBaseBranchSyncOutcome, RuntimeGitSyncSummary } from "@/runtime/types";
import { setHomeGitSummary } from "@/stores/workspace-metadata-store";

export interface UseBaseBranchAutosyncInput {
	currentProjectId: string | null;
	homeGitSummary: RuntimeGitSyncSummary | null;
	refreshGitHistory: () => void;
	/** Opt-in: rebase a diverged checkout instead of leaving it to the user. */
	autoRebaseDivergedBranch?: boolean;
	/** Rebase a divergence whose only local commits are Kanban's own. On by default. */
	autoRebaseMemoryOnlyDivergence?: boolean;
	/**
	 * Called when an automatic memory-only reconcile conflicts and an agent can resolve it.
	 * The hand-off dialog lives in the top bar, so this only *asks* for it; without a callback
	 * the failure is reported as a toast instead of disappearing.
	 */
	onAgentHandoffNeeded?: (() => void) | undefined;
}

/**
 * Outcomes that are not worth a toast: nothing changed, nothing to change, or a
 * divergence the board reports through its own control.
 *
 * `reconcile-conflicted` and `reconcile-blocked` are deliberately absent: a reconcile that could
 * not finish used to be swallowed here, which is what made a broken memory-only reconcile look
 * like "reconcile does not work" with no explanation anywhere.
 */
const SILENT_OUTCOMES: ReadonlySet<RuntimeBaseBranchSyncOutcome> = new Set([
	"up-to-date",
	"not-checked-out",
	"diverged",
	"memory-settled",
	"reconciled-rebase",
	"reconciled-merge",
]);

export function useBaseBranchAutosync({
	currentProjectId,
	homeGitSummary,
	refreshGitHistory,
	autoRebaseDivergedBranch = false,
	autoRebaseMemoryOnlyDivergence = true,
	onAgentHandoffNeeded,
}: UseBaseBranchAutosyncInput): void {
	const attemptedSignaturesRef = useRef<Set<string>>(new Set());
	const inFlightRef = useRef(false);
	const currentBranch = homeGitSummary?.currentBranch ?? null;
	const behindCount = homeGitSummary?.behindCount ?? 0;

	useEffect(() => {
		if (!currentProjectId || inFlightRef.current) {
			return;
		}
		// One attempt per project + branch + behind count: a diverged branch or a
		// conflicting stash leaves those unchanged, which is what stops the retry loop.
		const signature = `${currentProjectId}:${currentBranch ?? "*"}:${behindCount}`;
		if (attemptedSignaturesRef.current.has(signature)) {
			return;
		}
		attemptedSignaturesRef.current.add(signature);
		inFlightRef.current = true;
		let cancelled = false;

		void (async () => {
			try {
				const trpcClient = getRuntimeTrpcClient(currentProjectId);
				const result = await trpcClient.workspace.syncBaseBranch.mutate(
					currentBranch ? { baseRef: currentBranch } : {},
				);
				if (cancelled) {
					return;
				}
				if (result.summary) {
					setHomeGitSummary(result.summary);
				}
				// Kanban's own memory could not be pushed and it has stopped retrying quietly.
				// Rebasing the checkout would only hide that: the commits are already Kanban's own,
				// and what is broken is the push. Say so and leave the divergence control to the user.
				if (result.outcome === "diverged" && result.memoryOnly && result.error) {
					showAppToast({ intent: "warning", message: result.message, timeout: 9000 });
					return;
				}
				const shouldReconcile = autoRebaseDivergedBranch || (autoRebaseMemoryOnlyDivergence && result.memoryOnly);
				if (result.outcome === "diverged" && shouldReconcile) {
					// Opt-in only: rebase, never merge, and let the reconcile report conflicts.
					const reconciled = await trpcClient.workspace.reconcileBaseBranch.mutate({
						...(currentBranch ? { baseRef: currentBranch } : {}),
						strategy: "rebase",
					});
					if (cancelled) {
						return;
					}
					if (reconciled.summary) {
						setHomeGitSummary(reconciled.summary);
					}
					if (reconciled.ok) {
						refreshGitHistory();
						return;
					}
					// A conflicting reconcile is what the agent hand-off exists for, and the
					// worktree it needs is Kanban's own. Ask the top bar for it instead of
					// reporting a dead end; without that option, say what happened.
					if (reconciled.outcome === "reconcile-conflicted" && onAgentHandoffNeeded) {
						onAgentHandoffNeeded();
						return;
					}
					showAppToast({ intent: "warning", message: reconciled.message });
					return;
				}
				if (!SILENT_OUTCOMES.has(result.outcome)) {
					showAppToast({
						intent: result.ok ? "success" : "danger",
						icon: result.ok ? "tick" : "warning-sign",
						message: result.message,
						timeout: result.ok ? 5000 : 9000,
					});
				}
				if (result.ok) {
					refreshGitHistory();
				}
			} catch {
				// Transport-level failures (runtime not up yet, project switching) are
				// silent and retried on the next signature. Git-level problems come back
				// as structured `ok: false` responses and do toast.
			} finally {
				inFlightRef.current = false;
			}
		})();

		return () => {
			cancelled = true;
			inFlightRef.current = false;
		};
	}, [
		autoRebaseDivergedBranch,
		autoRebaseMemoryOnlyDivergence,
		behindCount,
		currentBranch,
		currentProjectId,
		onAgentHandoffNeeded,
		refreshGitHistory,
	]);
}
