// The project's default base ref for new tasks, editable from the open task's sidebar.
//
// A task worktree is a detached checkout, so the ref a *card* lands on is a card fact and stays on the
// top bar and the card itself. This band is the other thing a ref is used for: deciding what the
// new-task dialog preselects. `shrink-0`, like `LinkedCheckoutsSection` — `ColumnContextPanel` below it
// owns the shrinking and scrolling in that flex column.
import { GitBranch } from "lucide-react";
import type { ReactElement } from "react";

import { BranchSelectDropdown, type BranchSelectOption } from "@/components/branch-select-dropdown";

export interface DefaultBaseRefSectionProps {
	branchOptions: readonly BranchSelectOption[];
	/** Ref new tasks actually start from: the stored default, or the current branch as a fallback. */
	defaultBaseRef: string;
	/** The stored default when the repository no longer has that branch, else "". */
	missingDefaultBaseRef: string;
	isSaving?: boolean;
	onDefaultBaseRefChange?: (baseRef: string) => void;
}

export function DefaultBaseRefSection({
	branchOptions,
	defaultBaseRef,
	missingDefaultBaseRef,
	isSaving = false,
	onDefaultBaseRefChange,
}: DefaultBaseRefSectionProps): ReactElement | null {
	if (branchOptions.length === 0) {
		return null;
	}
	return (
		<section className="shrink-0 border-b border-border bg-surface-1 px-3 py-2">
			<div className="mb-1.5 flex min-w-0 items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-text-tertiary">
				<GitBranch size={12} />
				<span className="truncate">Default base ref</span>
			</div>
			<BranchSelectDropdown
				options={branchOptions}
				selectedValue={defaultBaseRef}
				onSelect={(value) => {
					onDefaultBaseRefChange?.(value);
				}}
				size="sm"
				fill
				showSelectedIndicator
				disabled={isSaving || !onDefaultBaseRefChange}
				emptyText="No branches detected"
			/>
			<p className="mt-1 text-[11px] text-text-secondary">New tasks start from this branch.</p>
			{missingDefaultBaseRef ? (
				// A branch can be deleted or renamed upstream, so the stored default can outlive it. Say
				// what happened and which branch new tasks use instead; the dropdown is the repair.
				<p className="mt-1 text-[11px] text-status-orange">
					<span className="font-mono">{missingDefaultBaseRef}</span> is no longer in this repository — new tasks
					use <span className="font-mono">{defaultBaseRef}</span>.
				</p>
			) : null}
		</section>
	);
}
