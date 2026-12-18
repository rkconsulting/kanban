// Authoring surface for skills: the list, the editor, and the way into a project.
//
// Skills are files the agent runtime discovers, so this dialog never invents a storage location:
// it reads and writes through the runtime's skill API, which owns the two roots Kanban may touch
// (`<repo>/.clinerules/skills` and `~/.cline/skills`) and refuses everything else.
import { BookOpen, Plus } from "lucide-react";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";

import { SkillEditorForm } from "@/components/skill-editor-form";
import { Button } from "@/components/ui/button";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogBody,
	AlertDialogCancel,
	AlertDialogDescription,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
	Dialog,
	DialogBody,
	DialogHeader,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { useSkills } from "@/hooks/use-skills";
import type { RuntimeSkill, RuntimeSkillSaveRequest, RuntimeSkillSummary } from "@/runtime/types";

type Selection = { kind: "new" } | { kind: "skill"; slug: string } | null;

const SCOPE_BADGE: Record<RuntimeSkillSummary["scope"], string> = {
	project: "project",
	global: "global",
	other: "external",
};

export function SkillsDialog({
	open,
	onOpenChange,
	workspaceId,
	onPromote,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	workspaceId: string | null;
	/** Duplicate a global skill into this project (Kanban files the promoting task). */
	onPromote?: (skill: RuntimeSkillSummary) => void;
}): ReactElement {
	const {
		skills,
		isLoading,
		error: listError,
		getSkill,
		saveSkill,
		removeSkill,
	} = useSkills({
		workspaceId,
		active: open,
	});
	const [selection, setSelection] = useState<Selection>(null);
	const [selected, setSelected] = useState<RuntimeSkill | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const [formError, setFormError] = useState<string | null>(null);
	const [pendingDelete, setPendingDelete] = useState<RuntimeSkillSummary | null>(null);

	useEffect(() => {
		if (!open) {
			setSelection(null);
			setSelected(null);
			setFormError(null);
			setPendingDelete(null);
		}
	}, [open]);

	useEffect(() => {
		if (selection?.kind !== "skill") {
			setSelected(null);
			return;
		}
		let cancelled = false;
		setSelected(null);
		void getSkill(selection.slug)
			.then((skill) => {
				if (!cancelled) {
					setSelected(skill);
				}
			})
			.catch((cause: unknown) => {
				if (!cancelled) {
					setFormError(cause instanceof Error ? cause.message : String(cause));
				}
			});
		return () => {
			cancelled = true;
		};
	}, [getSkill, selection]);

	const handleSave = useCallback(
		async (input: RuntimeSkillSaveRequest) => {
			setIsSaving(true);
			setFormError(null);
			try {
				const result = await saveSkill(input);
				if (!result.ok) {
					setFormError(result.error ?? "Could not save the skill.");
					return;
				}
				const saved = result.skills.find((skill) => skill.name === input.name.trim().toLowerCase());
				toast.success(
					result.status === "unchanged"
						? `"${input.name.trim()}" is already up to date.`
						: `"${input.name.trim()}" saved.`,
				);
				setSelection(saved ? { kind: "skill", slug: saved.slug } : null);
			} finally {
				setIsSaving(false);
			}
		},
		[saveSkill],
	);

	const handleConfirmDelete = useCallback(async () => {
		const target = pendingDelete;
		setPendingDelete(null);
		if (!target) {
			return;
		}
		const result = await removeSkill(target.slug);
		if (result.removed) {
			toast.success(`"${target.name}" deleted.`);
			setSelection(null);
			return;
		}
		toast.error(result.error ?? `"${target.name}" could not be deleted.`);
	}, [pendingDelete, removeSkill]);

	return (
		<>
			<AlertDialog
				open={pendingDelete !== null}
				onOpenChange={(next) => (next ? undefined : setPendingDelete(null))}
			>
				<AlertDialogHeader>
					<AlertDialogTitle>Delete "{pendingDelete?.name}"?</AlertDialogTitle>
				</AlertDialogHeader>
				<AlertDialogBody>
					<AlertDialogDescription>
						{pendingDelete?.path ?? "This skill"} is removed from disk. Tasks that selected it will run without
						it.
					</AlertDialogDescription>
				</AlertDialogBody>
				<AlertDialogFooter>
					<AlertDialogCancel asChild>
						<Button variant="default" onClick={() => setPendingDelete(null)}>
							Cancel
						</Button>
					</AlertDialogCancel>
					<AlertDialogAction asChild>
						<Button variant="danger" onClick={() => void handleConfirmDelete()}>
							Delete skill
						</Button>
					</AlertDialogAction>
				</AlertDialogFooter>
			</AlertDialog>
			<Dialog open={open} onOpenChange={onOpenChange} contentClassName="!max-w-4xl">
				<DialogHeader title="Skills" icon={<BookOpen size={16} />} />
				<DialogBody className="!p-0">
					<div className="flex min-h-[420px]">
						<div className="w-64 shrink-0 border-r border-border flex flex-col">
							<div className="p-2">
								<Button
									variant="subtle"
									size="sm"
									fill
									icon={<Plus size={14} />}
									onClick={() => setSelection({ kind: "new" })}
								>
									New skill
								</Button>
							</div>
							<div className="flex-1 overflow-y-auto px-2 pb-2">
								{isLoading ? (
									<div className="flex items-center gap-2 px-1 py-2 text-[12px] text-text-tertiary">
										<Spinner size={12} /> Loading skills…
									</div>
								) : null}
								{listError ? <p className="px-1 py-2 text-[12px] text-status-red">{listError}</p> : null}
								{!isLoading && !listError && skills.length === 0 ? (
									<p className="px-1 py-2 text-[12px] text-text-tertiary">No skills yet.</p>
								) : null}
								{skills.map((skill) => {
									const isActive = selection?.kind === "skill" && selection.slug === skill.slug;
									return (
										<button
											key={`${skill.scope}:${skill.slug}`}
											type="button"
											onClick={() => setSelection({ kind: "skill", slug: skill.slug })}
											className={`mb-1 w-full rounded-md px-2 py-1.5 text-left cursor-pointer ${
												isActive ? "bg-surface-3" : "hover:bg-surface-2"
											}`}
										>
											<span className="flex items-center justify-between gap-2">
												<span className="truncate text-[12px] text-text-primary">{skill.name}</span>
												<span className="shrink-0 text-[10px] uppercase tracking-wide text-text-tertiary">
													{SCOPE_BADGE[skill.scope]}
												</span>
											</span>
											{skill.description ? (
												<span className="mt-0.5 block truncate text-[11px] text-text-tertiary">
													{skill.description}
												</span>
											) : null}
										</button>
									);
								})}
							</div>
						</div>
						<div className="min-w-0 flex-1 overflow-y-auto p-4">
							{selection === null ? (
								<div className="flex h-full items-center justify-center text-[12px] text-text-tertiary">
									Pick a skill to edit it, or create a new one.
								</div>
							) : selection.kind === "skill" && !selected ? (
								<div className="flex items-center gap-2 text-[12px] text-text-tertiary">
									<Spinner size={12} /> Loading…
								</div>
							) : (
								<>
									<SkillEditorForm
										key={selection.kind === "skill" ? selection.slug : "new"}
										initial={selection.kind === "skill" ? selected : null}
										isSaving={isSaving}
										error={formError}
										onSave={(input) => void handleSave(input)}
										{...(selection.kind === "skill" && selected?.editable
											? { onDelete: () => setPendingDelete(selected) }
											: {})}
									/>
									{selection.kind === "skill" && selected?.scope === "global" && onPromote ? (
										<div className="mt-3 border-t border-border pt-3">
											<Button variant="default" size="sm" onClick={() => onPromote(selected)}>
												Copy into this project…
											</Button>
											<p className="mt-1 text-[11px] text-text-tertiary">
												Files a task that writes the skill into <code>.clinerules/skills</code>, names it in
												the project's agent docs, and lands the commit.
											</p>
										</div>
									) : null}
								</>
							)}
						</div>
					</div>
				</DialogBody>
			</Dialog>
		</>
	);
}
