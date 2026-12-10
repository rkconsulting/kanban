// User-triggered reconciliation of a diverged branch checkout.
//
// Nothing here runs on its own: the automatic sync only reports a divergence, and
// these actions are what the `⇅` control in the top bar calls. Keeping the
// mutations in one hook means the top bar and the settings path cannot disagree
// about which strategy was used or what a failed hand-off left behind.
import { useCallback, useEffect, useRef, useState } from "react";

import { showAppToast } from "@/components/app-toaster";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type { RuntimeBaseBranchReconcileStrategy } from "@/runtime/types";
import { setHomeGitSummary } from "@/stores/workspace-metadata-store";

export interface BranchReconcileHandoff {
	baseRef: string;
	/** Scratch worktree the agent resolves conflicts in; never the user's checkout. */
	worktreePath: string;
	conflictFiles: string[];
}

export interface UseBaseBranchReconcileInput {
	currentProjectId: string | null;
	refreshGitHistory: () => void;
	/** Resolve a conflicting rebase with an agent instead of leaving the branch diverged. */
	agentAssistedBranchReconcile?: boolean;
	/**
	 * Token the autosync bumps when it needs the window this hook feeds. It is consumed exactly
	 * once, and only while nothing else is running, so a request is never silently dropped.
	 */
	handoffRequestToken?: number;
}

export interface UseBaseBranchReconcileResult {
	isRunning: boolean;
	handoff: BranchReconcileHandoff | null;
	reconcile: (strategy: RuntimeBaseBranchReconcileStrategy) => Promise<void>;
	prepareAgentHandoff: () => Promise<boolean>;
	landHandoff: () => Promise<void>;
	discardHandoff: () => Promise<void>;
}

export function useBaseBranchReconcile({
	currentProjectId,
	refreshGitHistory,
	agentAssistedBranchReconcile = true,
	handoffRequestToken = 0,
}: UseBaseBranchReconcileInput): UseBaseBranchReconcileResult {
	const [isRunning, setIsRunning] = useState(false);
	const [handoff, setHandoff] = useState<BranchReconcileHandoff | null>(null);
	const consumedHandoffRequestTokenRef = useRef(0);

	const prepareAgentHandoff = useCallback(async (): Promise<boolean> => {
		if (!currentProjectId || isRunning) {
			return false;
		}
		setIsRunning(true);
		try {
			const trpcClient = getRuntimeTrpcClient(currentProjectId);
			const result = await trpcClient.workspace.prepareBranchReconcileWorktree.mutate({});
			if (result.worktreePath) {
				setHandoff({
					baseRef: result.baseRef,
					worktreePath: result.worktreePath,
					conflictFiles: result.conflictFiles,
				});
			}
			if (result.ok) {
				refreshGitHistory();
			}
			showAppToast({ intent: result.ok ? "success" : "warning", message: result.message });
			return result.ok;
		} catch (error) {
			showAppToast({
				intent: "danger",
				message: error instanceof Error ? error.message : "Could not prepare the scratch worktree.",
			});
			return false;
		} finally {
			setIsRunning(false);
		}
	}, [currentProjectId, isRunning, refreshGitHistory]);

	// The autosync decides *when* a memory-only divergence needs an agent; this hook owns the
	// dialog. Consuming the token here keeps that one decision point without a second store.
	useEffect(() => {
		if (!handoffRequestToken || handoffRequestToken === consumedHandoffRequestTokenRef.current) {
			return;
		}
		// A reconcile may still be running: leave the token unconsumed so this effect runs
		// again when it settles, instead of dropping the request.
		if (isRunning) {
			return;
		}
		consumedHandoffRequestTokenRef.current = handoffRequestToken;
		void prepareAgentHandoff();
	}, [handoffRequestToken, isRunning, prepareAgentHandoff]);

	const reconcile = useCallback(
		async (strategy: RuntimeBaseBranchReconcileStrategy) => {
			if (!currentProjectId || isRunning) {
				return;
			}
			setIsRunning(true);
			try {
				const trpcClient = getRuntimeTrpcClient(currentProjectId);
				const result = await trpcClient.workspace.reconcileBaseBranch.mutate({ strategy });
				if (result.summary) {
					setHomeGitSummary(result.summary);
				}
				if (result.ok) {
					refreshGitHistory();
				}
				showAppToast({
					intent: result.ok ? "success" : result.outcome === "reconcile-conflicted" ? "warning" : "danger",
					message: result.message,
				});
				// A conflicting rebase is exactly the case a human should not have to resolve by
				// hand, so the agent hand-off is offered immediately instead of waiting for a click.
				if (!result.ok && result.outcome === "reconcile-conflicted" && agentAssistedBranchReconcile) {
					void prepareAgentHandoff();
				}
			} catch (error) {
				showAppToast({
					intent: "danger",
					message: error instanceof Error ? error.message : "Could not reconcile the branch.",
				});
			} finally {
				setIsRunning(false);
			}
		},
		[agentAssistedBranchReconcile, currentProjectId, isRunning, prepareAgentHandoff, refreshGitHistory],
	);

	const landHandoff = useCallback(async () => {
		if (!currentProjectId || !handoff || isRunning) {
			return;
		}
		setIsRunning(true);
		try {
			const trpcClient = getRuntimeTrpcClient(currentProjectId);
			const result = await trpcClient.workspace.landBranchReconcileWorktree.mutate({
				worktreePath: handoff.worktreePath,
				baseRef: handoff.baseRef,
			});
			if (result.ok) {
				refreshGitHistory();
			}
			showAppToast({ intent: result.ok ? "success" : "warning", message: result.message });
		} catch (error) {
			showAppToast({
				intent: "danger",
				message: error instanceof Error ? error.message : "Could not apply the resolved rebase.",
			});
		} finally {
			setIsRunning(false);
			setHandoff(null);
		}
	}, [currentProjectId, handoff, isRunning, refreshGitHistory]);

	const discardHandoff = useCallback(async () => {
		if (!currentProjectId || !handoff) {
			setHandoff(null);
			return;
		}
		try {
			const trpcClient = getRuntimeTrpcClient(currentProjectId);
			await trpcClient.workspace.abortBranchReconcileWorktree.mutate({
				worktreePath: handoff.worktreePath,
				baseRef: handoff.baseRef,
			});
		} catch {
			// Best effort: the scratch worktree lives under Kanban's own directory.
		} finally {
			setHandoff(null);
		}
	}, [currentProjectId, handoff]);

	return { isRunning, handoff, reconcile, prepareAgentHandoff, landHandoff, discardHandoff };
}
