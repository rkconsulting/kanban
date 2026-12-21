// Settings -> Memory: machine-wide global memory.
//
// Deliberately separate from the project memory dialog: this file describes the
// machine, is never committed, and is shared by every project. The size readout
// shows the *rendered* block as well as the file, because the rendered block is
// what a session actually pays for.
import { GlobalMemoryDistillPanel } from "@/components/shared/global-memory-distill-panel";
import { GlobalMemoryShorthandEditor } from "@/components/shared/global-memory-shorthand-editor";
import { SettingToggleRow } from "@/components/shared/setting-toggle-row";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { type GlobalMemoryJobKind, useGlobalMemory } from "@/hooks/use-global-memory";
import type { RuntimeGlobalMemoryResponse, RuntimeGlobalMemorySettings } from "@/runtime/types";
import { GLOBAL_MEMORY_JOB_LABELS } from "@/utils/global-memory-job";

export function GlobalMemorySection({
	workspaceId,
	enabled,
}: {
	workspaceId: string | null;
	enabled: boolean;
}): React.ReactElement {
	const memory = useGlobalMemory(enabled);
	const settings = memory.draftSettings;
	const disabled = memory.isLoading || memory.isSaving || memory.runningJob !== null || settings === null;
	const updateSettings = (patch: Partial<RuntimeGlobalMemorySettings>) => {
		if (settings) {
			memory.setDraftSettings({ ...settings, ...patch });
		}
	};

	return (
		<div className="grid gap-3">
			<p className="text-text-secondary text-[13px] m-0">
				Machine-wide notes that apply to every project: where the projects are, what you call them, and how they
				relate. Stored in <code className="font-mono">~/.cline/kanban/global-memory.md</code>, never committed, and
				injected into each new session&apos;s system prompt.
			</p>

			<div className="flex items-center justify-between gap-2">
				<div className="text-[13px] text-text-primary">
					{memory.memory ? describeSize(memory.memory, settings?.maxBytes ?? 0) : "Loading…"}
				</div>
				<div className="flex gap-2">
					<JobButton kind="consolidate" memory={memory} disabled={disabled} />
					<JobButton kind="compact" memory={memory} disabled={disabled} />
				</div>
			</div>

			<JobStatus memory={memory} />

			{settings ? (
				<>
					<SettingToggleRow
						label="Inject global memory into agent sessions"
						checked={settings.enabled}
						disabled={disabled}
						onChange={(checked) => updateSettings({ enabled: checked })}
					/>
					<SettingToggleRow
						label="Auto-consolidate project memories into global memory"
						checked={settings.consolidationEnabled}
						disabled={disabled}
						onChange={(checked) => updateSettings({ consolidationEnabled: checked })}
					/>
					<SettingToggleRow
						label="Compact global memory when it exceeds the size limit"
						checked={settings.compactionEnabled}
						disabled={disabled}
						onChange={(checked) => updateSettings({ compactionEnabled: checked })}
					/>
					<label className="flex items-center gap-2 text-[13px] text-text-primary">
						Max injected size (bytes)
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

			<GlobalMemoryShorthandEditor
				projects={memory.memory?.projects ?? []}
				currentWorkspaceId={workspaceId}
				disabled={disabled}
				onTeach={memory.teachShorthand}
				onRemove={memory.removeShorthand}
			/>

			<h6 className="text-[12px] font-semibold uppercase tracking-wider text-text-secondary m-0">
				Global memory content
			</h6>
			<textarea
				rows={12}
				value={memory.draftContent}
				disabled={memory.isSaving}
				onChange={(event) => memory.setDraftContent(event.target.value)}
				placeholder={
					"## Cross-project\n- CBM drives CBP.\n\n## This machine\n- MCP servers are published through mcpo."
				}
				className="w-full rounded-md border border-border bg-surface-2 p-3 text-[13px] text-text-primary font-mono placeholder:text-text-tertiary focus:border-border-focus focus:outline-none resize-none disabled:opacity-40"
			/>

			<GlobalMemoryDistillPanel
				workspaceId={workspaceId}
				proposal={memory.proposal}
				isDistilling={memory.isDistilling}
				onDistill={async () => await memory.distill(workspaceId)}
				onAppend={async () => await memory.appendProposal(workspaceId)}
				onDismiss={memory.clearProposal}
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

/** The rendered block size is what costs context, so show it beside the file size. */
function describeSize(memory: RuntimeGlobalMemoryResponse, maxBytes: number): string {
	const fileLabel = memory.content.trim() ? `${(memory.size.bytes / 1024).toFixed(1)} KB on disk` : "Empty";
	const injectedLabel =
		memory.injectedBytes === 0 ? "not injected" : `${(memory.injectedBytes / 1024).toFixed(1)} KB injected`;
	const budget = maxBytes > 0 ? ` of ${(maxBytes / 1024).toFixed(1)} KB` : "";
	return `${fileLabel} · ${injectedLabel}${budget}`;
}

function JobButton({
	kind,
	memory,
	disabled,
}: {
	kind: GlobalMemoryJobKind;
	memory: ReturnType<typeof useGlobalMemory>;
	disabled: boolean;
}): React.ReactElement {
	const running = memory.runningJob === kind;
	const labels = GLOBAL_MEMORY_JOB_LABELS[kind];
	const run = kind === "consolidate" ? memory.consolidate : memory.compact;
	return (
		<Button
			size="sm"
			disabled={disabled}
			onClick={() => void run()}
			icon={running ? <Spinner size={12} /> : undefined}
		>
			{running ? labels.running : labels.idle}
		</Button>
	);
}

function JobStatus({ memory }: { memory: ReturnType<typeof useGlobalMemory> }): React.ReactElement | null {
	const job = memory.memory?.job ?? null;
	if (!job) {
		return null;
	}
	if (job.running) {
		return <p className="text-text-secondary text-[12px] m-0">A global memory pass is running in the background.</p>;
	}
	if (job.lastError) {
		return <p className="text-status-red text-[12px] m-0">Last pass failed: {job.lastError}</p>;
	}
	return null;
}
