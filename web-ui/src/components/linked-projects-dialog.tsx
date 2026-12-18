// Project-scoped surface for "which other projects does this one belong with".
//
// This is the declaration half of granted checkouts: a link records the relation, and each task
// still grants a checkout of a linked project for its own worktree. Both live outside the
// repository, so nothing here dirties or gets committed with the project's source.
import { AlertTriangle, FolderGit2, Link2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { LinkedProjectSelection } from "@/hooks/use-linked-projects";
import { useLinkedProjects } from "@/hooks/use-linked-projects";
import { formatPathForDisplay } from "@/utils/path-display";

export interface LinkedProjectsDialogProps {
	open: boolean;
	workspaceId: string | null;
	onOpenChange: (open: boolean) => void;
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
	const { linkedProjects, availableProjects, workspacePath, isLoading, isSaving, save } = useLinkedProjects(
		workspaceId,
		open,
	);
	const savedSelection = useMemo(() => selectionFromLinks(linkedProjects), [linkedProjects]);
	const [selection, setSelection] = useState<LinkedProjectSelection[]>([]);

	// Re-seed only when the stored links change, so an in-progress edit survives a refetch.
	useEffect(() => {
		setSelection(savedSelection);
	}, [savedSelection]);

	const missingLinks = linkedProjects.filter((link) => link.missing);
	const selectedIds = new Set(selection.map((entry) => entry.projectId));
	const isDirty = !isSameSelection(selection, savedSelection);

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
		if (await save(selection)) {
			onOpenChange(false);
		}
	}, [onOpenChange, save, selection]);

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
