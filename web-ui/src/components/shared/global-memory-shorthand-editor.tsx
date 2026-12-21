// The shorthand table: what the user calls each project (CBM, CBP, …).
//
// Curated, not derived — a shorthand cannot be inferred from a folder name, so
// this is the only place it comes from. A shorthand that already names another
// project is a conflict, not an update, so it opens a confirmation instead of
// silently re-pointing it.
//
// The project is selected by workspace id: two checkouts can share a folder name
// (two `kanban` clones), and a name is not a unique reference.

import { isValidShorthand, SHORTHAND_RULE_TEXT } from "@runtime-global-memory-shorthand-rules";
import { Plus, X } from "lucide-react";
import { useState } from "react";
import {
	GlobalMemoryShorthandConflictDialog,
	type ShorthandConflict,
} from "@/components/shared/global-memory-shorthand-conflict-dialog";
import { Button } from "@/components/ui/button";
import type { ShorthandTeachOutcome } from "@/hooks/use-global-memory";
import type { RuntimeGlobalProjectEntry } from "@/runtime/types";

export function GlobalMemoryShorthandEditor({
	projects,
	currentWorkspaceId,
	disabled,
	onTeach,
	onRemove,
}: {
	projects: RuntimeGlobalProjectEntry[];
	currentWorkspaceId: string | null;
	disabled: boolean;
	onTeach: (project: string, shorthand: string, force?: boolean) => Promise<ShorthandTeachOutcome>;
	onRemove: (shorthand: string) => Promise<void>;
}): React.ReactElement {
	const [selectedWorkspaceId, setSelectedWorkspaceId] = useState("");
	const [shorthand, setShorthand] = useState("");
	const [conflict, setConflict] = useState<ShorthandConflict | null>(null);
	const [isTeaching, setIsTeaching] = useState(false);

	const projectId =
		selectedWorkspaceId ||
		(currentWorkspaceId && projects.some((entry) => entry.workspaceId === currentWorkspaceId)
			? currentWorkspaceId
			: "");
	const projectName = projects.find((entry) => entry.workspaceId === projectId)?.name ?? projectId;
	const trimmed = shorthand.trim();
	const invalid = trimmed.length > 0 && !isValidShorthand(trimmed);
	const canTeach = !disabled && !isTeaching && projectId !== "" && trimmed.length > 0 && !invalid;

	const teach = async (force = false) => {
		if (!canTeach) {
			return;
		}
		setIsTeaching(true);
		try {
			const outcome = await onTeach(projectId, trimmed, force);
			if (outcome.status === "conflict") {
				setConflict({ shorthand: trimmed, previousProject: outcome.previousProject, projectName });
				return;
			}
			// The input keeps its text on failure: a refusal the user has to retype
			// is the same dead end as a click that cleared itself.
			if (outcome.status === "ok") {
				setShorthand("");
			}
		} finally {
			setIsTeaching(false);
		}
	};

	return (
		<div className="grid gap-2">
			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0">
				Project shorthands
			</h6>
			<p className="text-text-secondary text-[12px] m-0">
				Shorthands are how you refer to a project in a message. They are taught, never guessed, and they are
				machine-local: they live in global memory, not in the repository.
			</p>
			<div className="flex flex-wrap items-center gap-2">
				<select
					aria-label="Project"
					value={projectId}
					disabled={disabled || projects.length === 0}
					onChange={(event) => setSelectedWorkspaceId(event.target.value)}
					className="h-7 rounded-md border border-border bg-surface-2 px-2 text-xs text-text-primary focus:border-border-focus focus:outline-none disabled:opacity-40"
				>
					<option value="">Select a project…</option>
					{projects.map((entry) => (
						<option key={entry.workspaceId} value={entry.workspaceId}>
							{entry.name}
							{entry.missing ? " [missing]" : ""}
						</option>
					))}
				</select>
				<input
					aria-label="Shorthand"
					value={shorthand}
					disabled={disabled}
					placeholder="CBM"
					onChange={(event) => setShorthand(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter") {
							event.preventDefault();
							void teach();
						}
					}}
					className="h-7 w-[110px] rounded-md border border-border bg-surface-2 px-2 text-xs text-text-primary placeholder:text-text-tertiary focus:border-border-focus focus:outline-none disabled:opacity-40"
				/>
				<Button size="sm" disabled={!canTeach} onClick={() => void teach()} icon={<Plus size={14} />}>
					Teach
				</Button>
			</div>
			<p
				aria-live="polite"
				className={invalid ? "text-status-red text-[12px] m-0" : "text-text-tertiary text-[12px] m-0"}
			>
				{invalid
					? SHORTHAND_RULE_TEXT
					: projectId === ""
						? "Pick a project first, then type the shorthand you want to use for it."
						: SHORTHAND_RULE_TEXT}
			</p>
			<ul className="grid gap-1 m-0 p-0 list-none">
				{projects.flatMap((entry) =>
					entry.shorthands.map((short) => (
						<li key={`${entry.workspaceId}-${short}`} className="flex items-center gap-2 text-[13px]">
							<code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-[12px] text-text-primary">
								{short}
							</code>
							<span className="text-text-primary">{entry.name}</span>
							{entry.missing ? <span className="text-status-orange text-[12px]">[missing]</span> : null}
							<button
								type="button"
								aria-label={`Remove ${short}`}
								disabled={disabled}
								onClick={() => void onRemove(short)}
								className="ml-auto text-text-tertiary hover:text-status-red disabled:opacity-40"
							>
								<X size={14} />
							</button>
						</li>
					)),
				)}
			</ul>
			<GlobalMemoryShorthandConflictDialog
				conflict={conflict}
				onCancel={() => setConflict(null)}
				onConfirm={() => {
					setConflict(null);
					void teach(true);
				}}
			/>
		</div>
	);
}
