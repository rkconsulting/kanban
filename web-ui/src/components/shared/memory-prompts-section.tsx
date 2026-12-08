// Settings -> Memory: the global LLM prompts used by the background memory passes
// (create, compact, and merge two versions git could not reconcile). They are app-wide
// defaults; per-project memory state lives in the project view (Project memory dialog in
// the top bar).
import { Button } from "@/components/ui/button";
import { type ProjectMemoryPromptField, useProjectMemoryPrompts } from "@/hooks/use-project-memory-prompts";

interface PromptEditorConfig {
	field: ProjectMemoryPromptField;
	label: string;
	description: string;
	variables: ReadonlyArray<{ token: string; description: string }>;
}

const PROMPT_EDITORS: readonly PromptEditorConfig[] = [
	{
		field: "creationPrompt",
		label: "Memory creation prompt",
		description:
			"Used when archived task activity is consolidated into the project's memory file. The model must answer with markdown only.",
		variables: [
			{ token: "{{existing_memory}}", description: "current contents of .kanban/memory.md" },
			{ token: "{{history}}", description: "recent archived task activity" },
			{ token: "{{max_bytes}}", description: "configured memory size limit" },
		],
	},
	{
		field: "compactionPrompt",
		label: "Memory compaction prompt",
		description: "Used when a project's memory file grows past its size limit and has to be condensed.",
		variables: [
			{ token: "{{memory}}", description: "current memory contents to condense" },
			{ token: "{{max_bytes}}", description: "configured memory size limit" },
		],
	},
	{
		field: "mergePrompt",
		label: "Memory merge prompt",
		description:
			"Used when a branch move or a task landing has to reconcile two versions of the project memory file. Keep every durable fact from both sides.",
		variables: [
			{ token: "{{base}}", description: "the memory both sides started from" },
			{ token: "{{ours}}", description: "this checkout's memory" },
			{ token: "{{theirs}}", description: "the incoming memory from origin" },
			{ token: "{{max_bytes}}", description: "configured memory size limit" },
		],
	},
	{
		field: "globalCreationPrompt",
		label: "Global memory creation prompt",
		description:
			"Used when project memories are folded into the machine-wide global memory. The model must answer with markdown only.",
		variables: [
			{ token: "{{existing_memory}}", description: "current global memory" },
			{ token: "{{projects}}", description: "every registered project's memory" },
			{ token: "{{max_bytes}}", description: "configured injected-size limit" },
		],
	},
	{
		field: "globalCompactionPrompt",
		label: "Global memory compaction prompt",
		description: "Used when global memory grows past its injected-size limit and has to be condensed.",
		variables: [
			{ token: "{{memory}}", description: "current global memory to condense" },
			{ token: "{{max_bytes}}", description: "configured injected-size limit" },
		],
	},
	{
		field: "archiveDigestPrompt",
		label: "Archive digest prompt",
		description:
			"Used when an old archive range is compacted into one digest entry. The result is what a later search will find, so keep it specific.",
		variables: [
			{ token: "{{history}}", description: "the archived entries being replaced" },
			{ token: "{{entries}}", description: "how many entries the range holds" },
			{ token: "{{from}}", description: "ISO timestamp the range starts at" },
			{ token: "{{to}}", description: "ISO timestamp the range ends at" },
			{ token: "{{max_bytes}}", description: "digest size limit" },
		],
	},
];

export interface MemoryPromptsSectionProps {
	workspaceId: string | null;
	enabled: boolean;
}

export function MemoryPromptsSection({ workspaceId, enabled }: MemoryPromptsSectionProps): React.ReactElement {
	const prompts = useProjectMemoryPrompts(workspaceId, enabled);
	const disabled = prompts.isLoading || prompts.isSaving || prompts.prompts === null;

	return (
		<div className="grid gap-4">
			<p className="text-text-secondary text-[13px] m-0">
				Memory prompts are shared by every project. Memory content, size limits, and the automatic consolidation
				toggles live in the project itself - open the brain button in the header of a project to manage them.
			</p>

			{PROMPT_EDITORS.map((editor) => {
				const value = prompts.drafts[editor.field];
				const isAtDefault = value === prompts.defaults[editor.field];
				return (
					<div key={editor.field} className="grid gap-2">
						<div className="flex items-center justify-between gap-2">
							<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0">
								{editor.label}
							</h6>
							<Button
								variant="ghost"
								size="sm"
								disabled={disabled || isAtDefault}
								onClick={() => prompts.resetPromptToDefault(editor.field)}
							>
								Reset to default
							</Button>
						</div>
						<p className="text-text-secondary text-[13px] m-0">{editor.description}</p>
						<textarea
							rows={editor.field === "creationPrompt" || editor.field === "globalCreationPrompt" ? 10 : 6}
							value={value}
							disabled={disabled}
							aria-label={editor.label}
							onChange={(event) => prompts.setDraftPrompt(editor.field, event.target.value)}
							className="w-full rounded-md border border-border bg-surface-2 p-3 text-[13px] text-text-primary font-mono focus:border-border-focus focus:outline-none resize-none disabled:opacity-40"
						/>
						<PromptVariableList variables={editor.variables} />
					</div>
				);
			})}

			<div className="flex items-center justify-between gap-2">
				{prompts.error ? <p className="text-status-red text-[13px] m-0">{prompts.error}</p> : <span />}
				<Button
					size="sm"
					variant="primary"
					disabled={disabled || !prompts.hasUnsavedChanges}
					onClick={() => void prompts.save()}
				>
					{prompts.isSaving ? "Saving..." : "Save prompts"}
				</Button>
			</div>
		</div>
	);
}

function PromptVariableList({
	variables,
}: {
	variables: ReadonlyArray<{ token: string; description: string }>;
}): React.ReactElement {
	return (
		<ul className="grid gap-1 m-0 p-0 list-none">
			{variables.map((variable) => (
				<li key={variable.token} className="text-text-secondary text-[13px]">
					<code className="rounded border border-border bg-surface-2 px-1 py-0.5 font-mono text-[12px] text-text-primary">
						{variable.token}
					</code>{" "}
					- {variable.description}
				</li>
			))}
		</ul>
	);
}
