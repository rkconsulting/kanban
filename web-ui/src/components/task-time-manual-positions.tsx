// The additional positions a time report can carry: work the tracker cannot see (a deployment, a
// support call). 30-minute steps, because the report's half-hour rule starts here.
import { Plus, Trash2 } from "lucide-react";
import type { ReactElement } from "react";

import { Button } from "@/components/ui/button";
import type { RuntimeTaskTimeManualInput } from "@/runtime/types";

export const MANUAL_TIME_STEP_HOURS = 0.5;
const MAX_MANUAL_HOURS = 8;

const MANUAL_KINDS: Array<{ value: RuntimeTaskTimeManualInput["kind"]; label: string }> = [
	{ value: "deployment", label: "Deployment" },
	{ value: "testing", label: "Testing" },
	{ value: "support", label: "Team support" },
	{ value: "documentation", label: "Documentation" },
	{ value: "other", label: "Other…" },
];

export interface ManualPositionRow {
	kind: RuntimeTaskTimeManualInput["kind"];
	label: string;
	hours: number;
}

export function emptyManualPositionRow(): ManualPositionRow {
	return { kind: "deployment", label: "", hours: MANUAL_TIME_STEP_HOURS };
}

/** The rows as the generate request wants them (hours → ms, blank label → null). */
export function toManualInputs(rows: readonly ManualPositionRow[]): RuntimeTaskTimeManualInput[] {
	return rows.map((row) => ({
		kind: row.kind,
		label: row.label.trim().length > 0 ? row.label.trim() : null,
		ms: Math.round(row.hours * 60 * 60 * 1000),
	}));
}

/** The stored positions as editable rows (an existing record seeds the editor). */
export function toManualRows(
	entries: readonly { kind: RuntimeTaskTimeManualInput["kind"]; label: string | null; ms: number }[],
): ManualPositionRow[] {
	return entries.map((entry) => ({
		kind: entry.kind,
		label: entry.label ?? "",
		hours: Math.max(MANUAL_TIME_STEP_HOURS, entry.ms / (60 * 60 * 1000)),
	}));
}

function ManualRowEditor({
	row,
	onChange,
	onRemove,
}: {
	row: ManualPositionRow;
	onChange: (patch: Partial<ManualPositionRow>) => void;
	onRemove: () => void;
}): ReactElement {
	return (
		<div className="flex items-center gap-2">
			<select
				className="h-7 rounded-sm border border-border bg-surface-2 px-1.5 text-[12px] text-text-primary"
				value={row.kind}
				onChange={(event) => onChange({ kind: event.target.value as ManualPositionRow["kind"] })}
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

export function ManualPositionsEditor({
	rows,
	onAdd,
	onUpdate,
	onRemove,
}: {
	rows: readonly ManualPositionRow[];
	onAdd: () => void;
	onUpdate: (index: number, patch: Partial<ManualPositionRow>) => void;
	onRemove: (index: number) => void;
}): ReactElement {
	return (
		<div className="flex flex-col gap-2">
			<div className="text-[11px] font-medium uppercase tracking-wide text-text-tertiary">Additional positions</div>
			{rows.length === 0 ? (
				<div className="text-[11px] text-text-tertiary">
					Add deployment or support work the tracker cannot see. It is included in the report.
				</div>
			) : null}
			{rows.map((row, index) => (
				<ManualRowEditor
					key={index}
					row={row}
					onChange={(patch) => onUpdate(index, patch)}
					onRemove={() => onRemove(index)}
				/>
			))}
			<div>
				<Button size="sm" variant="subtle" icon={<Plus size={12} />} onClick={onAdd}>
					Add position
				</Button>
			</div>
		</div>
	);
}
