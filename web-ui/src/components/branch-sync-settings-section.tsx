// Branch-sync and landing preferences.
//
// A checkout that carries the user's own commits is never rebased without an explicit
// choice, because that moves their work. Everything Kanban does on its own behalf - a task
// landing that has to integrate a base branch that moved, and a checkout whose only local
// commits are Kanban's memory commits - is on by default: those are the two cases where the
// alternative is a push that can never succeed.
import * as RadixCheckbox from "@radix-ui/react-checkbox";
import { Check } from "lucide-react";

interface BranchSyncSettingsSectionProps {
	autoRebaseDivergedBranch: boolean;
	agentAssistedBranchReconcile: boolean;
	landAutoRebase: boolean;
	autoRebaseMemoryOnlyDivergence: boolean;
	memorySquashOnOrigin: boolean;
	disabled: boolean;
	onAutoRebaseChange: (enabled: boolean) => void;
	onAgentAssistedChange: (enabled: boolean) => void;
	onLandAutoRebaseChange: (enabled: boolean) => void;
	onAutoRebaseMemoryOnlyChange: (enabled: boolean) => void;
	onMemorySquashChange: (enabled: boolean) => void;
}

function BranchSyncCheckboxRow({
	id,
	label,
	description,
	checked,
	disabled,
	onCheckedChange,
}: {
	id: string;
	label: string;
	description: string;
	checked: boolean;
	disabled: boolean;
	onCheckedChange: (checked: boolean) => void;
}): React.ReactElement {
	return (
		<div className="mt-2">
			<label htmlFor={id} className="flex items-center gap-2 text-[13px] text-text-primary cursor-pointer">
				<RadixCheckbox.Root
					id={id}
					aria-label={label}
					checked={checked}
					disabled={disabled}
					onCheckedChange={(next) => onCheckedChange(next === true)}
					className="flex h-4 w-4 cursor-pointer items-center justify-center rounded border border-border bg-surface-2 data-[state=checked]:bg-accent data-[state=checked]:border-accent disabled:cursor-default disabled:opacity-40"
				>
					<RadixCheckbox.Indicator>
						<Check size={12} className="text-white" />
					</RadixCheckbox.Indicator>
				</RadixCheckbox.Root>
				<span>{label}</span>
			</label>
			<p className="text-text-secondary text-[13px] ml-6 mt-0 mb-0">{description}</p>
		</div>
	);
}

export function BranchSyncSettingsSection({
	autoRebaseDivergedBranch,
	agentAssistedBranchReconcile,
	landAutoRebase,
	autoRebaseMemoryOnlyDivergence,
	memorySquashOnOrigin,
	disabled,
	onAutoRebaseChange,
	onAgentAssistedChange,
	onLandAutoRebaseChange,
	onAutoRebaseMemoryOnlyChange,
	onMemorySquashChange,
}: BranchSyncSettingsSectionProps): React.ReactElement {
	return (
		<div className="rounded-lg border border-border bg-surface-0 px-4 py-3 mb-4">
			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0 mb-1">
				Branch sync
			</h6>
			<p className="text-text-secondary text-[13px] mt-0 mb-0">
				When your checkout has commits of its own that origin does not, Kanban reports it instead of touching them.
				These options let Kanban rebase that branch onto origin.
			</p>
			<BranchSyncCheckboxRow
				id="runtime-settings-auto-rebase-diverged-branch"
				label="Rebase diverged branches automatically"
				description="Runs the rebase as soon as the background sync sees a diverged branch. Conflicts are aborted and reported, never left half-applied."
				checked={autoRebaseDivergedBranch}
				disabled={disabled}
				onCheckedChange={onAutoRebaseChange}
			/>
			<BranchSyncCheckboxRow
				id="runtime-settings-agent-assisted-reconcile"
				label="Resolve conflicts with an agent"
				description="When a rebase or a task landing conflicts, an agent resolves it in a scratch worktree (or the task worktree) and Kanban applies the verified result. Your checkout is never touched by the agent."
				checked={agentAssistedBranchReconcile}
				disabled={disabled}
				onCheckedChange={onAgentAssistedChange}
			/>
			<BranchSyncCheckboxRow
				id="runtime-settings-land-auto-rebase"
				label="Integrate the base branch when landing a task"
				description="A task worktree is created detached from its base branch, so once that branch moves a plain push can never succeed. With this on, `kanban task land` rebases the task worktree onto origin before pushing."
				checked={landAutoRebase}
				disabled={disabled}
				onCheckedChange={onLandAutoRebaseChange}
			/>
			<BranchSyncCheckboxRow
				id="runtime-settings-auto-rebase-memory-only"
				label="Rebase checkout divergence that is only project memory"
				description="When every local commit a checkout has and origin does not is a Kanban memory commit, the divergence is Kanban's own bookkeeping. Rebase it without asking instead of showing the divergence control."
				checked={autoRebaseMemoryOnlyDivergence}
				disabled={disabled}
				onCheckedChange={onAutoRebaseMemoryOnlyChange}
			/>
			<BranchSyncCheckboxRow
				id="runtime-settings-memory-squash-on-origin"
				label="Squash memory into a memory-only origin commit"
				description="When origin's tip is itself a memory-only commit, fold the local memory into it with a lease-protected push so history keeps one memory commit instead of a stack. Rewrites that one published commit."
				checked={memorySquashOnOrigin}
				disabled={disabled}
				onCheckedChange={onMemorySquashChange}
			/>
		</div>
	);
}
