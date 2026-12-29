// The skill selector of the new/edit task dialog.
//
// A skill is chosen, not merged into the prompt: the card stores the id and the runtime inlines
// the instructions on the launch turn. The description under the select is what tells the user
// which one they just picked, and "Manage skills…" is the way in to authoring — the same dialog
// the composer's picker opens.
import { BookOpen, Settings2 } from "lucide-react";
import type { ReactElement } from "react";

import { NativeSelect } from "@/components/ui/native-select";
import type { RuntimeSkillSummary } from "@/runtime/types";

const SCOPE_LABELS: Record<RuntimeSkillSummary["scope"], string> = {
	project: "project",
	global: "global",
	other: "external",
};

export function TaskSkillPicker({
	skills,
	value,
	selectedName,
	onChange,
	onManageSkills,
	disabled = false,
}: {
	skills: RuntimeSkillSummary[];
	/** Skill id stored on the card, or null for "no skill". */
	value: string | null;
	/** Display name of the card's skill, so a skill that no longer exists is still named. */
	selectedName?: string | null;
	onChange: (skill: RuntimeSkillSummary | null) => void;
	onManageSkills?: () => void;
	disabled?: boolean;
}): ReactElement {
	const selected = value ? skills.find((skill) => skill.id === value) : undefined;
	const missing = Boolean(value) && !selected;
	const description =
		selected?.description ?? (missing ? "This skill no longer exists; the task will run without it." : "");

	return (
		<div className="min-w-0">
			<div className="flex items-center justify-between gap-2 mb-1">
				<span className="text-[11px] text-text-secondary inline-flex items-center gap-1">
					<BookOpen size={11} />
					Skill
				</span>
				{onManageSkills ? (
					<button
						type="button"
						onClick={onManageSkills}
						className="inline-flex shrink-0 items-center gap-1 text-[11px] text-text-secondary hover:text-text-primary cursor-pointer"
					>
						<Settings2 size={11} />
						Manage skills
					</button>
				) : null}
			</div>
			<NativeSelect
				size="sm"
				fill
				value={value ?? ""}
				disabled={disabled}
				onChange={(event) => {
					const nextId = event.currentTarget.value;
					onChange(nextId ? (skills.find((skill) => skill.id === nextId) ?? null) : null);
				}}
				aria-label="Skill applied to this task"
			>
				<option value="">No skill</option>
				{missing ? <option value={value ?? ""}>{selectedName || value} (missing)</option> : null}
				{skills.map((skill) => (
					<option key={`${skill.scope}:${skill.slug}`} value={skill.id}>
						{skill.name} · {SCOPE_LABELS[skill.scope]}
					</option>
				))}
			</NativeSelect>
			{description ? (
				<p className="mt-1 text-[11px] text-text-tertiary leading-snug line-clamp-2">{description}</p>
			) : null}
		</div>
	);
}
