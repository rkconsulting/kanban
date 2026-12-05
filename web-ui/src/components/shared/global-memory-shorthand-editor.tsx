// The shorthand table: what the user calls each project (CBM, CBP, …).
//
// Curated, not derived — a shorthand cannot be inferred from a folder name, so
// this is the only place it comes from. A shorthand that already names another
// project is a conflict, not an update.

import { Plus, X } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { RuntimeGlobalProjectEntry } from "@/runtime/types";

export function GlobalMemoryShorthandEditor({
	projects,
	disabled,
	onTeach,
	onRemove,
}: {
	projects: RuntimeGlobalProjectEntry[];
	disabled: boolean;
	onTeach: (project: string, shorthand: string) => Promise<void>;
	onRemove: (shorthand: string) => Promise<void>;
}): React.ReactElement {
	const [project, setProject] = useState("");
	const [shorthand, setShorthand] = useState("");

	const teach = async () => {
		const target = project.trim();
		const short = shorthand.trim();
		if (!target || !short) {
			return;
		}
		await onTeach(target, short);
		setShorthand("");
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
					value={project}
					disabled={disabled || projects.length === 0}
					onChange={(event) => setProject(event.target.value)}
					className="h-7 rounded-md border border-border bg-surface-2 px-2 text-xs text-text-primary focus:border-border-focus focus:outline-none disabled:opacity-40"
				>
					<option value="">Select a project…</option>
					{projects.map((entry) => (
						<option key={entry.workspaceId} value={entry.name}>
							{entry.name}
						</option>
					))}
				</select>
				<input
					aria-label="Shorthand"
					value={shorthand}
					disabled={disabled}
					placeholder="CBM"
					onChange={(event) => setShorthand(event.target.value)}
					className="h-7 w-[110px] rounded-md border border-border bg-surface-2 px-2 text-xs text-text-primary placeholder:text-text-tertiary focus:border-border-focus focus:outline-none disabled:opacity-40"
				/>
				<Button
					size="sm"
					disabled={disabled || !project.trim() || !shorthand.trim()}
					onClick={() => void teach()}
					icon={<Plus size={14} />}
				>
					Teach
				</Button>
			</div>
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
		</div>
	);
}
