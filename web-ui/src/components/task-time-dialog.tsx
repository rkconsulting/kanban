// Finalizing a task's time tracking: the tracked buckets, extra positions for work the tracker
// cannot see (deployment, a support call), and the report the agent writes.
//
// Finalizing is on demand and dispatches one agent turn on the task's own session; that turn ends
// with the `time_tracking_report` tool, so this dialog never writes the report itself.
import { Plus, Timer, Trash2 } from "lucide-react";
import { useState } from "react";

import { Button } from "@/components/ui/button";
import { CopyButton } from "@/components/ui/copy-button";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { useTaskTime } from "@/hooks/use-task-time";
import type { RuntimeTaskTimeManualInput } from "@/runtime/types";
import { formatDuration } from "@/utils/format-duration";

export const MANUAL_TIME_STEP_HOURS = 0.5;
const MAX_MANUAL_HOURS = 8;

const MANUAL_KINDS: Array<{ value: RuntimeTaskTimeManualInput["kind"]; label: string }> = [
	{ value: "deployment", label: "Deployment" },
	{ value: "testing", label: "Testing" },
	{ value: "support", label: "Team support" },
	{ value: "documentation", label: "Documentation" },
	{ value: "other", label: "Other…" },
];

interface ManualRow {
	kind: RuntimeTaskTimeManualInput["kind"];
	label: string;
	hours: number;
}

export interface TaskTimeDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	taskId: string;
	workspaceId: string | null;
	/** Defaults to the runtime setting when omitted. */
	language?: "en" | "de";
}

function emptyRow(): ManualRow {
	return { kind: "deployment", label: "", hours: MANUAL_TIME_STEP_HOURS };
}

function ManualRowEditor({
	row,
	onChange,
	onRemove,
}: {
	row: ManualRow;
	onChange: (patch: Partial<ManualRow>) => void;
	onRemove: () => void;
}): React.ReactElement {
	return (
		<div className="flex items-center gap-2">
			<select
				className="h-7 rounded-sm border border-border bg-surface-2 px-1.5 text-[12px] text-text-primary"
				value={row.kind}
				onChange={(event) => onChange({ kind: event.target.value as ManualRow["kind"] })}
				aria-label="Position type"
			>
				{MANUAL_KINDS.map((option) => (
					<option key={option.value} value={option.value}>
						{option.label}
					</option>
				))}
			</select>
			{row.kind === "other" ? (
				<input
					className="h-7 min-w-0 flex-1 rounded-sm border border-border bg-surface-2 px-1.5 text-[12px] text-text-primary"
					placeholder="What was it?"
					value={row.label}
					onChange={(event) => onChange({ label: event.target.value })}
					aria-label="Position description"
				/>
			) : null}
			<select
				className="h-7 rounded-sm border border-border bg-surface-2 px-1.5 text-[12px] text-text-primary"
				value={row.hours}
				onChange={(event) => onChange({ hours: Number(event.target.value) })}
				aria-label="Position duration"
			>
				{Array.from({ length: MAX_MANUAL_HOURS * 2 }, (_, step) => (step + 1) * MANUAL_TIME_STEP_HOURS).map(
					(hours) => (
						<option key={hours} value={hours}>
							{hours} h
						</option>
					),
				)}
			</select>
			<Button
				size="xs"
				variant="ghost"
				icon={<Trash2 size={12} />}
				onClick={onRemove}
				aria-label="Remove position"
			/>
		</div>
	);
}

export function TaskTimeDialog({
	open,
	onOpenChange,
	taskId,
	workspaceId,
	language,
}: TaskTimeDialogProps): React.ReactElement {
	const { data, isFinalizing, finalize } = useTaskTime(workspaceId, taskId, open);
	const [rows, setRows] = useState<ManualRow[]>([]);

	const updateRow = (index: number, patch: Partial<ManualRow>) => {
		setRows((current) => current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)));
	};

	const submit = async () => {
		const manual: RuntimeTaskTimeManualInput[] = rows.map((row) => ({
			kind: row.kind,
			label: row.label.trim().length > 0 ? row.label.trim() : null,
			ms: Math.round(row.hours * 60 * 60 * 1000),
		}));
		await finalize({ manual, ...(language ? { language } : {}) });
	};

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogHeader title="Task time" icon={<Timer size={16} />} />
			<DialogBody className="flex flex-col gap-4">
				<div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-text-secondary">
					<span title="Measured: the transcript viewer was open on this task (including the create task dialog)">
						Your focused time
					</span>
					<span className="text-right text-text-primary">{formatDuration(data?.timeFocussedMs ?? 0)}</span>
					<span title="Measured: from the turn's first model request to the end of the turn">
						Agent working time
					</span>
					<span className="text-right text-text-primary">{formatDuration(data?.agentTimeMs ?? 0)}</span>
					{data && data.inferredBetweenMs > 0 ? (
						<>
							<span title="Inferred: the gaps between two visits to this task, when they look like work">
								Between turns (inferred)
							</span>
							<span className="text-right text-text-primary">
								~{formatDuration(data.inferredBetweenMs)}
								<span className="text-text-tertiary"> · {data.inferredBetweenGaps} gaps</span>
							</span>
						</>
					) : null}
					{data?.estimatedPreMs != null ? (
						<>
							<span title="The agent's estimate of work before this task existed (a bug report, a meeting)">
								Before the task (estimated)
							</span>
							<span className="text-right text-text-primary">~{formatDuration(data.estimatedPreMs)}</span>
						</>
					) : null}
					{data?.estimatedPostMs != null ? (
						<>
							<span title="The agent's estimate of the deployment the work needs afterwards">
								After the task (estimated)
							</span>
							<span className="text-right text-text-primary">~{formatDuration(data.estimatedPostMs)}</span>
						</>
					) : null}
					<span>Manual positions</span>
					<span className="text-right text-text-primary">{formatDuration(data?.manualMs ?? 0)}</span>
					{data?.betweenTurn ? (
						<>
							<span>Reading between turns (estimate)</span>
							<span className="text-right text-text-tertiary">
								~{formatDuration(data.betweenTurn.meanMs)} / turn
							</span>
						</>
					) : null}
					<span className="font-medium text-text-secondary">Measured total</span>
					<span className="text-right font-medium text-text-primary">{formatDuration(data?.totalMs ?? 0)}</span>
					{data && data.estimatedMs > 0 ? (
						<>
							<span>Estimates</span>
							<span className="text-right text-text-tertiary">~{formatDuration(data.estimatedMs)}</span>
						</>
					) : null}
				</div>
				{data?.estimatedReason ? (
					<div className="text-[11px] text-text-tertiary">Estimate: {data.estimatedReason}</div>
				) : null}
				{data?.doneAt ? (
					<div className="text-[11px] text-text-tertiary">
						Moved to Done on {new Date(data.doneAt).toLocaleDateString()} — the post-task estimate hangs on that
						moment.
					</div>
				) : null}

				<div className="flex flex-col gap-2">
					<div className="text-[11px] font-medium uppercase tracking-wide text-text-tertiary">
						Additional positions
					</div>
					{rows.length === 0 ? (
						<div className="text-[11px] text-text-tertiary">
							Add deployment or support work the tracker cannot see. It is included in the report.
						</div>
					) : null}
					{rows.map((row, index) => (
						<ManualRowEditor
							key={index}
							row={row}
							onChange={(patch) => updateRow(index, patch)}
							onRemove={() => setRows((current) => current.filter((_, rowIndex) => rowIndex !== index))}
						/>
					))}
					<div>
						<Button
							size="sm"
							variant="subtle"
							icon={<Plus size={12} />}
							onClick={() => setRows((current) => [...current, emptyRow()])}
						>
							Add position
						</Button>
					</div>
				</div>

				<div className="flex flex-col gap-1">
					<div className="flex items-center justify-between gap-2">
						<div className="text-[11px] font-medium uppercase tracking-wide text-text-tertiary">
							{data?.report ? `Report (${data.report.language})` : "Report"}
						</div>
						{data?.report ? <CopyButton text={data.report.markdown} label="Copy report" /> : null}
					</div>
					{data?.report ? (
						<pre className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-surface-0 p-2 text-[12px] leading-relaxed text-text-primary">
							{data.report.markdown}
						</pre>
					) : (
						<div className="text-[11px] text-text-tertiary">
							No report yet. Finalizing sends one agent turn that writes it from the commits, this task's
							transcript and the tracked time.
						</div>
					)}
				</div>
			</DialogBody>
			<DialogFooter>
				<Button size="sm" variant="subtle" onClick={() => onOpenChange(false)}>
					Close
				</Button>
				<Button size="sm" variant="primary" disabled={isFinalizing} onClick={() => void submit()}>
					{isFinalizing ? "Finalizing…" : "Finalize time"}
				</Button>
			</DialogFooter>
		</Dialog>
	);
}
