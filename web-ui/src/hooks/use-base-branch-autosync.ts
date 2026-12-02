// Keeps the local checkout of the current branch in step with origin.
//
// Task agents push straight to `origin/<base ref>`, so the user's own checkout
// drifts behind after every task commit. This runs the runtime-side
// `workspace.syncBaseBranch` once per (branch, behind count) signature; the runtime
// resolves it as a fast-forward only - it never rewrites local commits, and it
// reports instead of guessing when uncommitted work conflicts.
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
}

/** Outcomes that are not worth a toast: nothing changed, or nothing to change. */
const SILENT_OUTCOMES: ReadonlySet<RuntimeBaseBranchSyncOutcome> = new Set(["up-to-date", "not-checked-out"]);

export function useBaseBranchAutosync({
	currentProjectId,
	homeGitSummary,
	refreshGitHistory,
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
	}, [behindCount, currentBranch, currentProjectId, refreshGitHistory]);
}
