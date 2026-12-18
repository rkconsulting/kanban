// The fields of one skill. Mounted with a `key` per skill, so switching rows resets the form
// without an effect that races the user's typing.
import type { ReactElement } from "react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import type { RuntimeSkill, RuntimeSkillSaveRequest } from "@/runtime/types";

const INPUT_CLASS =
	"w-full rounded-md border border-border-bright bg-surface-3 px-2.5 py-1.5 text-[13px] text-text-primary placeholder:text-text-tertiary focus:border-border-focus focus:outline-none";

export interface SkillEditorValues {
	name: string;
	description: string;
	instructions: string;
	scope: "project" | "global";
}

export function SkillEditorForm({
	initial,
	isSaving,
	error,
	onSave,
	onDelete,
}: {
	/** The skill being edited, or null for a new one. */
	initial: RuntimeSkill | null;
	isSaving: boolean;
	error: string | null;
	onSave: (input: RuntimeSkillSaveRequest) => void;
	onDelete?: () => void;
}): ReactElement {
	const [values, setValues] = useState<SkillEditorValues>({
		name: initial?.slug ?? "",
		description: initial?.description ?? "",
		instructions: initial?.instructions ?? "",
		// Global is the default: a skill is a machine capability first, and promoting it into a
		// project is a separate, explicit action.
		scope: initial?.scope === "project" ? "project" : "global",
	});
	const patch = (next: Partial<SkillEditorValues>) => setValues((current) => ({ ...current, ...next }));
	const canSave = Boolean(values.name.trim() && values.description.trim() && values.instructions.trim());

	return (
		<div className="flex flex-col gap-2.5">
			<label className="flex flex-col gap-1">
				<span className="text-[11px] text-text-secondary">Name (used as the skill id and folder)</span>
				<input
					value={values.name}
					onChange={(event) => patch({ name: event.target.value })}
					placeholder="weekly-time-report"
					className={INPUT_CLASS}
				/>
			</label>
			<div className="flex flex-col gap-1">
				<span className="text-[11px] text-text-secondary">Where it lives</span>
				<NativeSelect
					size="sm"
					value={values.scope}
					onChange={(event) => patch({ scope: event.currentTarget.value === "project" ? "project" : "global" })}
				>
					<option value="global">Global — every project on this machine</option>
					<option value="project">Project — committed with this repository</option>
				</NativeSelect>
			</div>
			<label className="flex flex-col gap-1">
				<span className="text-[11px] text-text-secondary">
					When to use it (the description the agent matches on)
				</span>
				<input
					value={values.description}
					onChange={(event) => patch({ description: event.target.value })}
					placeholder="Summarise git activity into a time-tracking report. Use when asked for hours…"
					className={INPUT_CLASS}
				/>
			</label>
			<label className="flex flex-col gap-1">
				<span className="text-[11px] text-text-secondary">Instructions</span>
				<textarea
					value={values.instructions}
					onChange={(event) => patch({ instructions: event.target.value })}
					placeholder={"# Steps\n1. …\n\n# Output\n…"}
					rows={12}
					className={`${INPUT_CLASS} resize-none font-mono text-[12px] leading-relaxed`}
				/>
			</label>
			{error ? <p className="text-[12px] text-status-red">{error}</p> : null}
			<div className="flex items-center justify-between gap-2">
				{onDelete ? (
					<Button variant="danger" size="sm" onClick={onDelete} disabled={isSaving}>
						Delete
					</Button>
				) : (
					<span />
				)}
				<Button
					variant="primary"
					size="sm"
					disabled={!canSave || isSaving}
					onClick={() =>
						onSave({
							...(initial ? { previousSlug: initial.slug } : {}),
							name: values.name.trim(),
							description: values.description.trim(),
							instructions: values.instructions,
							scope: values.scope,
						})
					}
				>
					{initial ? "Save skill" : "Create skill"}
				</Button>
			</div>
		</div>
	);
}
