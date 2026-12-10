// The one-glyph ("⇅") control that stands in for a diverged branch.
//
// A divergence lasts until somebody resolves it, so it must not be a toast: a toast
// interrupts once and is gone, and the old code re-raised it on every load. This
// control only exists while the checkout is ahead AND behind origin, and it holds
// the three ways out of that state.
import * as RadixPopover from "@radix-ui/react-popover";
import { useState } from "react";
import { buildBranchDivergencePrompt } from "@/agent-actions/branch-divergence-prompt";
import { BranchReconcileHandoffDialog } from "@/components/shared/branch-reconcile-handoff-dialog";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { useBaseBranchReconcile } from "@/hooks/use-base-branch-reconcile";
import { useRuntimeProjectConfig } from "@/runtime/use-runtime-project-config";
import { useHomeGitSummaryValue } from "@/stores/workspace-metadata-store";

interface BaseBranchDivergenceControlProps {
	currentProjectId: string | null;
	refreshGitHistory: () => void;
	/**
	 * Bumped by the autosync when an automatic memory-only reconcile conflicted. This control
	 * owns the hand-off dialog, so the request lands here and is consumed once.
	 */
	handoffRequestToken?: number;
}

export function BaseBranchDivergenceControl({
	currentProjectId,
	refreshGitHistory,
	handoffRequestToken,
}: BaseBranchDivergenceControlProps): React.ReactElement | null {
	const homeGitSummary = useHomeGitSummaryValue();
	// Diverged state is derived from the summary, so the control can stay dormant (and
	// skip the settings request) unless somebody actually has something to resolve.
	const isDiverged =
		Boolean(homeGitSummary?.currentBranch) &&
		(homeGitSummary?.aheadCount ?? 0) > 0 &&
		(homeGitSummary?.behindCount ?? 0) > 0;
	const { config } = useRuntimeProjectConfig(currentProjectId, { enabled: isDiverged });
	const [isOpen, setIsOpen] = useState(false);
	const { isRunning, handoff, reconcile, prepareAgentHandoff, landHandoff, discardHandoff } = useBaseBranchReconcile({
		currentProjectId,
		refreshGitHistory,
		agentAssistedBranchReconcile: config?.agentAssistedBranchReconcile ?? true,
		...(handoffRequestToken !== undefined ? { handoffRequestToken } : {}),
	});

	const branchLabel = homeGitSummary?.currentBranch ?? null;
	if (!branchLabel || !isDiverged) {
		return null;
	}
	const aheadCount = homeGitSummary?.aheadCount ?? 0;
	const behindCount = homeGitSummary?.behindCount ?? 0;

	const agentAssistedEnabled = config?.agentAssistedBranchReconcile ?? false;
	const summaryLabel = `${aheadCount} local, ${behindCount} from origin`;
	const prompt = handoff
		? buildBranchDivergencePrompt({
				baseRef: handoff.baseRef,
				worktreePath: handoff.worktreePath,
				conflictFiles: handoff.conflictFiles,
				template: config?.resolveDivergencePromptTemplate,
				templateDefault: config?.resolveDivergencePromptTemplateDefault,
			})
		: "";

	return (
		<>
			<RadixPopover.Root open={isOpen} onOpenChange={setIsOpen}>
				<Tooltip side="bottom" content={`${branchLabel} has diverged from origin (${summaryLabel}).`}>
					<RadixPopover.Trigger asChild>
						<Button
							variant="ghost"
							size="sm"
							aria-label={`Branch diverged from origin: ${summaryLabel}`}
							data-testid="base-branch-divergence-button"
							className="font-mono text-status-orange"
						>
							{/* Its own element: the `sm` preset sets the button's text size, and
							    `cn` does not merge conflicting utilities. */}
							<span className="text-[18px] leading-none">⇅</span>
						</Button>
					</RadixPopover.Trigger>
				</Tooltip>
				<RadixPopover.Portal>
					<RadixPopover.Content
						className="z-50 w-[300px] rounded-lg border border-border bg-surface-2 p-3 shadow-xl"
						style={{ animation: "kb-tooltip-show 100ms ease" }}
						sideOffset={5}
						align="start"
					>
						<p className="m-0 text-[13px] font-medium text-text-primary">{branchLabel}</p>
						<p className="mt-1 mb-3 text-[12px] text-text-secondary">
							{aheadCount} commit{aheadCount === 1 ? "" : "s"} not on origin, {behindCount} commit
							{behindCount === 1 ? "" : "s"} on origin not here. Fast-forward is impossible until they are
							reconciled.
						</p>
						<div className="flex flex-col gap-1.5">
							<Button
								variant="primary"
								size="sm"
								fill
								disabled={isRunning}
								onClick={() => void reconcile("rebase")}
							>
								{isRunning ? <Spinner size={12} /> : null}
								Rebase onto origin
							</Button>
							<Button size="sm" fill disabled={isRunning} onClick={() => void reconcile("merge")}>
								Merge origin in
							</Button>
							{agentAssistedEnabled && !handoff ? (
								<Button size="sm" fill disabled={isRunning} onClick={() => void prepareAgentHandoff()}>
									Resolve with agent…
								</Button>
							) : null}
						</div>
						<p className="mt-2 mb-0 text-[11px] text-text-tertiary">
							Rebase keeps history linear. Merge adds a merge commit. Neither pushes anything.
						</p>
					</RadixPopover.Content>
				</RadixPopover.Portal>
			</RadixPopover.Root>
			<BranchReconcileHandoffDialog
				open={handoff !== null}
				handoff={handoff}
				prompt={prompt}
				isApplying={isRunning}
				onApply={() => void landHandoff()}
				onDiscard={() => void discardHandoff()}
			/>
		</>
	);
}
