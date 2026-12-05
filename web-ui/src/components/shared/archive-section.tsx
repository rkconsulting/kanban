// Settings -> Memory: the local raw history archive.
//
// The archive is permanent by default, so nothing here runs implicitly: both
// destructive actions preview first and only apply from the preview row.
import { SettingToggleRow } from "@/components/shared/setting-toggle-row";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { useArchive } from "@/hooks/use-archive";
import type { RuntimeArchivePolicy } from "@/runtime/types";

export function ArchiveSection({
	workspaceId,
	enabled,
}: {
	workspaceId: string | null;
	enabled: boolean;
}): React.ReactElement {
	const archive = useArchive(workspaceId, enabled);
	const policy = archive.draftPolicy;
	if (!workspaceId) {
		return <p className="text-text-secondary text-[13px] m-0">Select a project to manage its archive.</p>;
	}
	const disabled = archive.isLoading || archive.isRunning || policy === null;
	const update = (patch: Partial<RuntimeArchivePolicy>) => {
		if (policy) {
			archive.setDraftPolicy({ ...policy, ...patch });
		}
	};
	const stats = archive.stats;

	return (
		<div className="grid gap-3">
			<p className="text-text-secondary text-[13px] m-0">
				Every finished agent turn is archived locally in
				<code className="font-mono"> ~/.cline/kanban/workspaces/&lt;id&gt;/archive</code>. It is never committed,
				and it is the input for the memory passes. Compacting replaces an old range with one summary; pruning
				deletes whole old files. Both preview first.
			</p>

			<div className="text-[13px] text-text-primary">
				{stats
					? `${stats.files} file(s) · ${stats.entries} entries · ${(stats.bytes / 1024).toFixed(1)} KB across ${stats.tasks.length} task(s)`
					: "Loading…"}
			</div>

			{policy ? (
				<>
					<SettingToggleRow
						label="Run archive housekeeping automatically"
						checked={policy.enabled}
						disabled={archive.isRunning}
						onChange={(checked) => update({ enabled: checked })}
					/>
					<NumberRow
						label="Compact ranges older than (days)"
						value={policy.compactOlderThanDays}
						disabled={archive.isRunning}
						onChange={(value) => update({ compactOlderThanDays: value })}
					/>
					<NumberRow
						label="Prune ranges older than (days)"
						value={policy.pruneOlderThanDays}
						disabled={archive.isRunning}
						onChange={(value) => update({ pruneOlderThanDays: value })}
					/>
				</>
			) : null}

			<div className="flex flex-wrap gap-2">
				<Button
					size="sm"
					disabled={disabled}
					onClick={() => void archive.runPreview("compact")}
					icon={archive.isRunning ? <Spinner size={12} /> : undefined}
				>
					Preview compaction
				</Button>
				<Button size="sm" disabled={disabled} onClick={() => void archive.runPreview("prune")}>
					Preview prune
				</Button>
				<Button size="sm" disabled={disabled} onClick={() => void archive.savePolicy()}>
					Save policy
				</Button>
			</div>

			{archive.preview ? (
				<div className="grid gap-2 rounded-md border border-border bg-surface-2 p-3">
					<p className="text-[13px] text-text-primary m-0">
						{archive.previewAction === "prune"
							? describePrunePreview(archive.preview)
							: describeCompactPreview(archive.preview)}
					</p>
					<div className="flex justify-end gap-2">
						<Button size="sm" onClick={archive.dismissPreview}>
							Cancel
						</Button>
						<Button size="sm" variant="danger" onClick={() => void archive.applyAction()}>
							{archive.previewAction === "prune" ? "Delete these files" : "Replace with digests"}
						</Button>
					</div>
				</div>
			) : null}

			{archive.error ? <p className="text-status-red text-[13px] m-0">{archive.error}</p> : null}
		</div>
	);
}

function describePrunePreview(preview: NonNullable<ReturnType<typeof useArchive>["preview"]>): string {
	if (!("candidates" in preview.plan)) {
		return "Nothing to prune.";
	}
	const { plan } = preview;
	if (plan.candidates.length === 0) {
		return "No sealed file is older than that, so nothing would be deleted.";
	}
	const kept =
		plan.straddling.length > 0 ? ` ${plan.straddling.length} file(s) straddle the cutoff and are kept whole.` : "";
	return `Would delete ${plan.candidates.length} file(s) containing ${plan.deletedEntries} entries (${(plan.deletedBytes / 1024).toFixed(1)} KB).${kept}`;
}

function describeCompactPreview(preview: NonNullable<ReturnType<typeof useArchive>["preview"]>): string {
	if (!("tooSmall" in preview.plan)) {
		return "Nothing to compact.";
	}
	const { plan } = preview;
	if (plan.tasks.length === 0) {
		return plan.tooSmall.length > 0
			? "The only old ranges are too small to be worth a model call."
			: "No sealed file is older than that, so nothing would be compacted.";
	}
	const files = plan.tasks.reduce((total, task) => total + task.files, 0);
	const entries = plan.tasks.reduce((total, task) => total + task.entries, 0);
	return `Would replace ${files} file(s) containing ${entries} entries with ${plan.tasks.length} summary digest(s).`;
}

function NumberRow({
	label,
	value,
	disabled,
	onChange,
}: {
	label: string;
	value: number;
	disabled: boolean;
	onChange: (value: number) => void;
}): React.ReactElement {
	return (
		<label className="flex items-center gap-2 text-[13px] text-text-primary">
			{label}
			<input
				type="number"
				min={0}
				value={value}
				disabled={disabled}
				onChange={(event) => onChange(Math.max(0, Number.parseInt(event.target.value, 10) || 0))}
				className="h-7 w-[100px] rounded-md border border-border bg-surface-2 px-2 text-xs text-text-primary focus:border-border-focus focus:outline-none disabled:opacity-40"
			/>
		</label>
	);
}
