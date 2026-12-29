// Asks the runtime to keep the local checkout of the current branch in step with origin.
//
// The decision is the runtime's (`workspace.autosyncBaseBranch`): fast-forward, let the sync
// settle Kanban's own project-memory commits, and rebase a divergence whose only local commits
// are those memory commits. A land runs the same ladder for its own project with nobody
// watching, so this hook covers the one thing the runtime cannot see: a checkout that drifted
// while nothing landed here (another machine, a CLI push). It asks once per (branch, behind
// count) and then only reports - it never reconciles anything itself.
//
// A diverged branch is deliberately NOT a toast: it is a state that lasts until somebody acts,
// and the top bar shows a one-glyph control for it instead.
//
// It fires on project load with no branch known, because the home git summary only exists after
// a manual fetch. The runtime fills in the current branch itself.
import { useEffect, useRef } from "react";
import { showAppToast } from "@/components/app-toaster";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type { RuntimeBaseBranchSyncOutcome, RuntimeGitSyncSummary } from "@/runtime/types";
import { setHomeGitSummary } from "@/stores/workspace-metadata-store";

export interface UseBaseBranchAutosyncInput {
	currentProjectId: string | null;
	homeGitSummary: RuntimeGitSyncSummary | null;
	refreshGitHistory: () => void;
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
	// Another Kanban operation held the repository: nothing was tried and the next sync picks it up.
	"lock-busy",
	"reconciled-rebase",
	"reconciled-merge",
]);

export function useBaseBranchAutosync({
	currentProjectId,
	homeGitSummary,
	refreshGitHistory,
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
				const result = await trpcClient.workspace.autosyncBaseBranch.mutate(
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
				// A conflicting reconcile is what the agent hand-off exists for, and the worktree it
				// needs is Kanban's own. Ask the top bar for it instead of reporting a dead end;
				// without that option, say what happened.
				if (result.outcome === "reconcile-conflicted" && onAgentHandoffNeeded) {
					onAgentHandoffNeeded();
					return;
				}
				if (!SILENT_OUTCOMES.has(result.outcome)) {
					// A reconcile that did not finish is something the user can resolve, not a broken
					// app: it reads as a warning whatever the runtime's `ok` says.
					const reconcileIncomplete = result.outcome === "reconcile-blocked";
					showAppToast({
						intent: result.ok ? "success" : reconcileIncomplete || result.memoryOnly ? "warning" : "danger",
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
	}, [behindCount, currentBranch, currentProjectId, onAgentHandoffNeeded, refreshGitHistory]);
}
