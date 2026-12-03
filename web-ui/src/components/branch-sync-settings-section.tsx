// Branch-sync preferences. Both default to off: reconciling a diverged checkout
// moves local commits, so it has to be an explicit choice rather than something the
// background sync does on its own.
import * as RadixCheckbox from "@radix-ui/react-checkbox";
import { Check } from "lucide-react";

interface BranchSyncSettingsSectionProps {
	autoRebaseDivergedBranch: boolean;
	agentAssistedBranchReconcile: boolean;
	disabled: boolean;
	onAutoRebaseChange: (enabled: boolean) => void;
	onAgentAssistedChange: (enabled: boolean) => void;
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
	disabled,
	onAutoRebaseChange,
	onAgentAssistedChange,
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
				label="Offer agent-assisted conflict resolution"
				description="When a rebase conflicts, Kanban can prepare a scratch worktree and hand the agent a prompt that resolves the conflicts there. Your checkout is never touched by the agent."
				checked={agentAssistedBranchReconcile}
				disabled={disabled}
				onCheckedChange={onAgentAssistedChange}
			/>
		</div>
	);
}
