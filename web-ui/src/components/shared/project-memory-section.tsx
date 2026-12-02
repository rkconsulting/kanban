// Project memory editor: repo-local memories injected into agent sessions.
// Auto-consolidation turns local raw history into these memories, and compaction
// keeps them within the configured size budget. Every setting here is stored in
// the project's own `.kanban/config.json`; the LLM prompts are global defaults
// edited in Settings -> Memory.
import * as RadixSwitch from "@radix-ui/react-switch";
import { Button } from "@/components/ui/button";
import { useProjectMemory } from "@/hooks/use-project-memory";
import type { RuntimeProjectMemorySettings, RuntimeProjectMemorySize } from "@/runtime/types";

export interface ProjectMemorySectionProps {
	workspaceId: string | null;
	enabled: boolean;
}

export function ProjectMemorySection({ workspaceId, enabled }: ProjectMemorySectionProps): React.ReactElement {
	const memory = useProjectMemory(workspaceId, enabled);
	const settings = memory.draftSettings;
	const disabled = memory.isLoading || memory.isSaving || memory.isRunningJob || settings === null;

	if (!workspaceId) {
		return <p className="text-text-secondary text-[13px]">Select a project to manage its memory.</p>;
	}

	const updateSettings = (patch: Partial<RuntimeProjectMemorySettings>) => {
		if (settings) {
			memory.setDraftSettings({ ...settings, ...patch });
		}
	};

	return (
		<div className="grid gap-3">
			<div className="flex items-center justify-between gap-2">
				<div>
					<div className="text-[13px] text-text-primary">Memory file</div>
					<div className="text-text-secondary text-[12px]">
						{memory.memory ? formatSize(memory.memory.size) : "Empty"}
					</div>
				</div>
				<div className="flex gap-2">
					<Button size="sm" onClick={() => void memory.consolidate()} disabled={disabled}>
						Consolidate now
					</Button>
					<Button size="sm" onClick={() => void memory.compact()} disabled={disabled}>
						Compact now
					</Button>
				</div>
			</div>

			<p className="text-text-secondary text-[13px] m-0">
				Memories live in <code className="font-mono">.kanban/memory.md</code> inside the repo. Raw history is
				archived locally and consolidated into memories with the default model, and each automatic update is
				committed for you so it travels with the project.
			</p>

			{settings ? (
				<>
					<ToggleRow
						label="Inject project memory into agent sessions"
						checked={settings.enabled}
						disabled={disabled}
						onChange={(checked) => updateSettings({ enabled: checked })}
					/>
					<ToggleRow
						label="Auto-consolidate archived history into memory"
						checked={settings.consolidationEnabled}
						disabled={disabled}
						onChange={(checked) => updateSettings({ consolidationEnabled: checked })}
					/>
					<ToggleRow
						label="Compact memory when it exceeds the size limit"
						checked={settings.compactionEnabled}
						disabled={disabled}
						onChange={(checked) => updateSettings({ compactionEnabled: checked })}
					/>
					<label className="flex items-center gap-2 text-[13px] text-text-primary">
						Max size (bytes)
						<input
							type="number"
							min={1024}
							value={settings.maxBytes}
							disabled={disabled}
							onChange={(event) => updateSettings({ maxBytes: Number.parseInt(event.target.value, 10) || 1024 })}
							className="h-7 w-[140px] rounded-md border border-border bg-surface-2 px-2 text-xs text-text-primary focus:border-border-focus focus:outline-none disabled:opacity-40"
						/>
					</label>
				</>
			) : null}

			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0 mt-1">
				Memory content
			</h6>
			<textarea
				rows={12}
				value={memory.draftContent}
				disabled={memory.isSaving}
				onChange={(event) => memory.setDraftContent(event.target.value)}
				placeholder="No project memory yet. Facts recorded by completed tasks will appear here."
				className="w-full rounded-md border border-border bg-surface-2 p-3 text-[13px] text-text-primary font-mono placeholder:text-text-tertiary focus:border-border-focus focus:outline-none resize-none disabled:opacity-40"
			/>
			<div className="flex items-center justify-between gap-2">
				{memory.error ? <p className="text-status-red text-[13px] m-0">{memory.error}</p> : <span />}
				<div className="flex gap-2">
					<Button size="sm" disabled={disabled} onClick={() => void memory.saveSettings()}>
						Save settings
					</Button>
					<Button size="sm" variant="primary" disabled={disabled} onClick={() => void memory.saveContent()}>
						Save memory
					</Button>
				</div>
			</div>
		</div>
	);
}

function ToggleRow({
	label,
	checked,
	disabled,
	onChange,
}: {
	label: string;
	checked: boolean;
	disabled: boolean;
	onChange: (checked: boolean) => void;
}): React.ReactElement {
	return (
		<div className="flex items-center gap-2">
			<RadixSwitch.Root
				checked={checked}
				disabled={disabled}
				onCheckedChange={onChange}
				className="relative h-5 w-9 rounded-full bg-surface-4 data-[state=checked]:bg-accent cursor-pointer disabled:opacity-40"
			>
				<RadixSwitch.Thumb className="block h-4 w-4 rounded-full bg-white shadow-sm transition-transform translate-x-0.5 data-[state=checked]:translate-x-[18px]" />
			</RadixSwitch.Root>
			<span className="text-[13px] text-text-primary">{label}</span>
		</div>
	);
}

function formatSize(size: RuntimeProjectMemorySize): string {
	if (size.bytes === 0) {
		return "Empty";
	}
	const kb = size.bytes / 1024;
	const sizeLabel = kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${kb.toFixed(1)} KB`;
	return `${sizeLabel} · ~${size.approxTokens.toLocaleString()} tokens`;
}
