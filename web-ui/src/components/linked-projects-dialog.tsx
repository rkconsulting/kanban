// Project-scoped surface for "which other projects does this one belong with".
//
// This is the declaration half of granted checkouts: a link records the relation, and each task
// still grants a checkout of a linked project for its own worktree. Both live outside the
// repository, so nothing here dirties or gets committed with the project's source.
import { AlertTriangle, FolderGit2, Link2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { SettingToggleRow } from "@/components/shared/setting-toggle-row";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { LinkedProjectSelection } from "@/hooks/use-linked-projects";
import { useLinkedProjects } from "@/hooks/use-linked-projects";
import type { RuntimeLinkedProjectHandoffSettings } from "@/runtime/types";
import { formatPathForDisplay } from "@/utils/path-display";

export interface LinkedProjectsDialogProps {
	open: boolean;
	workspaceId: string | null;
	onOpenChange: (open: boolean) => void;
}

/** Mirrors the runtime defaults; only used until the stored settings load. */
const DEFAULT_HANDOFF_SETTINGS: RuntimeLinkedProjectHandoffSettings = {
	autoStart: true,
	maxTasksPerCall: 4,
};

function areSameHandoffSettings(
	left: RuntimeLinkedProjectHandoffSettings,
	right: RuntimeLinkedProjectHandoffSettings,
): boolean {
	return left.autoStart === right.autoStart && left.maxTasksPerCall === right.maxTasksPerCall;
}

function selectionFromLinks(linkedProjects: Array<{ projectId: string; label: string }>): LinkedProjectSelection[] {
	return linkedProjects.map((link) => ({ projectId: link.projectId, label: link.label }));
}

function isSameSelection(left: LinkedProjectSelection[], right: LinkedProjectSelection[]): boolean {
	if (left.length !== right.length) {
		return false;
	}
	const rightIds = new Set(right.map((entry) => entry.projectId));
	return left.every((entry) => rightIds.has(entry.projectId));
}

export function LinkedProjectsDialog({
	open,
	workspaceId,
	onOpenChange,
}: LinkedProjectsDialogProps): React.ReactElement {
	const { linkedProjects, availableProjects, handoffSettings, workspacePath, isLoading, isSaving, save } =
		useLinkedProjects(workspaceId, open);
	const savedSelection = useMemo(() => selectionFromLinks(linkedProjects), [linkedProjects]);
	const savedHandoff = useMemo(() => handoffSettings ?? DEFAULT_HANDOFF_SETTINGS, [handoffSettings]);
	const [selection, setSelection] = useState<LinkedProjectSelection[]>([]);
	const [handoff, setHandoff] = useState<RuntimeLinkedProjectHandoffSettings>(DEFAULT_HANDOFF_SETTINGS);

	// Re-seed only when the stored links change, so an in-progress edit survives a refetch.
	// Returning the current value when nothing differs is what ends the effect: React bails out
	// of the re-render, so a refetch that produced an equal selection cannot re-trigger this.
	useEffect(() => {
		setSelection((current) => (isSameSelection(current, savedSelection) ? current : savedSelection));
	}, [savedSelection]);

	useEffect(() => {
		setHandoff((current) => (areSameHandoffSettings(current, savedHandoff) ? current : savedHandoff));
	}, [savedHandoff]);

	const missingLinks = linkedProjects.filter((link) => link.missing);
	const selectedIds = new Set(selection.map((entry) => entry.projectId));
	const isDirty = !isSameSelection(selection, savedSelection) || !areSameHandoffSettings(handoff, savedHandoff);

	const toggleProject = useCallback((projectId: string, checked: boolean) => {
		setSelection((current) => {
			if (!checked) {
				return current.filter((entry) => entry.projectId !== projectId);
			}
			if (current.some((entry) => entry.projectId === projectId)) {
				return current;
			}
			return [...current, { projectId }];
		});
	}, []);

	const handleSave = useCallback(async () => {
		if (await save(selection, handoff)) {
			onOpenChange(false);
		}
	}, [handoff, onOpenChange, save, selection]);

	return (
		<Dialog open={open} onOpenChange={onOpenChange} contentClassName="!max-w-[720px]">
			<DialogHeader title="Linked projects" icon={<FolderGit2 size={16} />} />
			<DialogBody>
				{workspacePath ? (
					<p className="text-text-secondary font-mono text-xs m-0 mb-1 break-all">
						{formatPathForDisplay(workspacePath)}
					</p>
				) : null}
				<p className="text-text-secondary text-[13px] m-0 mb-3">
					A linked project is one this project often needs work in. An agent can then work in a checkout of it
					instead of handing the task off — but a task still has to grant the checkout itself, from its{" "}
					<span className="text-text-primary">Linked checkouts</span> section.
				</p>
				<p className="text-text-tertiary text-[12px] m-0 mb-3">
					Links are stored on this machine by Kanban, not in the project's repository, so they never appear in a
					commit or a clone.
				</p>

				{isLoading ? (
					<div className="flex items-center gap-2 py-3 text-[13px] text-text-secondary">
						<Spinner size={14} /> Loading projects…
					</div>
				) : availableProjects.length === 0 ? (
					<p className="text-text-secondary text-[13px] m-0 py-2">
						There is no other project registered yet. Add one from the sidebar first.
					</p>
				) : (
					<div className="flex flex-col gap-0.5" data-testid="linked-projects-list">
						{availableProjects.map((project) => (
							<Checkbox
								key={project.id}
								checked={selectedIds.has(project.id)}
								onCheckedChange={(checked) => toggleProject(project.id, checked)}
								disabled={isSaving}
								label={project.name}
								description={formatPathForDisplay(project.path)}
							/>
						))}
					</div>
				)}

				{/* A handoff is the other half of this dialog: a linked project is worked in place,
				    everything else is handed off. The policy is stored beside the links and never
				    committed, so a project's checkout cannot start agents differently for the team. */}
				<div
					className="mt-4 rounded-md border border-border bg-surface-2/40 px-3 py-2.5"
					data-testid="linked-projects-handoff-settings"
				>
					<div className="mb-1 text-[11px] font-medium uppercase tracking-wide text-text-tertiary">
						Task handoffs
					</div>
					<p className="mb-2 text-[12px] text-text-secondary">
						A handoff files a follow-up task in another project. When it starts automatically, the agent's next
						turn does not depend on someone clicking Start. The agent may override this for a single handoff only
						when you tell it to.
					</p>
					<SettingToggleRow
						label="Start handed-off tasks automatically"
						checked={handoff.autoStart}
						disabled={isSaving}
						onChange={(checked) => setHandoff((current) => ({ ...current, autoStart: checked }))}
					/>
					<div className="mt-2 flex items-center gap-2">
						<label htmlFor="linked-projects-handoff-max" className="text-[13px] text-text-primary">
							Tasks per handoff
						</label>
						<input
							id="linked-projects-handoff-max"
							type="number"
							min={1}
							max={8}
							value={handoff.maxTasksPerCall}
							disabled={isSaving || !handoff.autoStart}
							onChange={(event) => {
								const next = Number.parseInt(event.target.value, 10);
								if (!Number.isFinite(next)) {
									return;
								}
								setHandoff((current) => ({
									...current,
									maxTasksPerCall: Math.min(8, Math.max(1, next)),
								}));
							}}
							className="w-16 rounded-md border border-border bg-surface-2 px-2 py-1 text-sm text-text-primary disabled:opacity-40"
						/>
						<span className="text-[12px] text-text-tertiary">
							Only bounds auto-started work — each started task is a worktree and a session.
						</span>
					</div>
				</div>

				{missingLinks.length > 0 ? (
					<div className="mt-3 rounded-md border border-status-orange/40 bg-status-orange/10 px-3 py-2">
						<div className="flex items-center gap-1.5 text-[12px] font-medium text-status-orange">
							<AlertTriangle size={12} /> No longer registered
						</div>
						<ul className="mt-1 mb-0 flex list-none flex-col gap-1 p-0">
							{missingLinks.map((link) => (
								<li key={link.projectId} className="flex items-center justify-between gap-2">
									<span className="truncate text-[12px] text-text-secondary">
										{link.projectName} — this link points at a project that is gone, so it grants nothing.
									</span>
									<Button
										size="xs"
										variant="ghost"
										onClick={() =>
											setSelection((current) =>
												current.filter((entry) => entry.projectId !== link.projectId),
											)
										}
									>
										Remove
									</Button>
								</li>
							))}
						</ul>
					</div>
				) : null}
			</DialogBody>
			<DialogFooter>
				<Button variant="ghost" onClick={() => onOpenChange(false)} disabled={isSaving}>
					Cancel
				</Button>
				<Button
					variant="primary"
					icon={<Link2 size={14} />}
					onClick={() => {
						void handleSave();
					}}
					disabled={!isDirty || isSaving}
				>
					{isSaving ? "Saving…" : "Save"}
				</Button>
			</DialogFooter>
		</Dialog>
	);
}
