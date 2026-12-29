// The report box inside the task-time dialog: spinner while generating, an editable text when the
// report is there, and a stale marker when the tracked time moved since it was generated.
//
// The report is never "final" — it can be regenerated at any time, and the text can be edited and
// saved. Nothing about a generation touches the task's transcript.
import { AlertTriangle, RefreshCw, Save } from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";

import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import type { RuntimeTaskTimeResponse } from "@/runtime/types";

export interface TaskTimeReportBoxProps {
	data: RuntimeTaskTimeResponse | null;
	isGenerating: boolean;
	isSaving: boolean;
	onSave: (markdown: string) => void;
}

function formatGeneratedAt(at: number): string {
	return new Date(at).toLocaleString();
}

export function TaskTimeReportBox({ data, isGenerating, isSaving, onSave }: TaskTimeReportBoxProps): ReactElement {
	const report = data?.report ?? null;
	const [draft, setDraft] = useState<string | null>(null);

	// A new report replaces whatever text was being edited: the edit was against the old one.
	useEffect(() => {
		setDraft(null);
	}, [report?.id]);

	const value = draft ?? report?.markdown ?? "";
	const dirty = draft !== null && draft !== (report?.markdown ?? "");
	const generationError = data?.reportError ?? null;

	const body = isGenerating ? (
		<div
			className="flex min-h-24 items-center gap-2 rounded-md border border-border bg-surface-0 p-3 text-[12px] text-text-secondary"
			data-testid="task-time-report-generating"
		>
			<Spinner size={14} />
			<span>Generating the report…</span>
		</div>
	) : report ? (
		<div className="flex flex-col gap-1">
			<textarea
				className="h-44 w-full resize-none overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-surface-0 p-2 font-mono text-[12px] leading-relaxed text-text-primary"
				value={value}
				onChange={(event) => setDraft(event.target.value)}
				aria-label="Time-tracking report text"
				data-testid="task-time-report-text"
			/>
			<div className="flex items-center justify-between gap-2 text-[11px] text-text-tertiary">
				<span>
					Generated {formatGeneratedAt(report.generatedAt)} · {report.language === "de" ? "Deutsch" : "English"}
					{report.editedAt ? ` · edited ${formatGeneratedAt(report.editedAt)}` : ""}
				</span>
				{dirty ? (
					<Button
						size="xs"
						variant="subtle"
						icon={<Save size={12} />}
						disabled={isSaving}
						onClick={() => onSave(draft ?? "")}
					>
						{isSaving ? "Saving…" : "Save"}
					</Button>
				) : null}
			</div>
		</div>
	) : (
		<div className="rounded-md border border-border bg-surface-0 p-3 text-[11px] text-text-tertiary">
			No report yet. "Generate report" writes one from the commits, the task's transcript, the tracked time and the
			land report. It runs in the background and never appears in the transcript.
		</div>
	);

	return (
		<div className="flex flex-col gap-1.5">
			<div className="flex items-center justify-between gap-2">
				<div className="text-[11px] font-medium uppercase tracking-wide text-text-tertiary">
					{report ? `Report (${report.language === "de" ? "de" : "en"})` : "Report"}
				</div>
				{data?.reportStale && report ? (
					<span
						className="inline-flex items-center gap-1 text-[11px] text-status-orange"
						title="The tracked total changed since this report was generated — regenerate it to pick the change up."
						data-testid="task-time-report-stale"
					>
						<AlertTriangle size={12} /> stale
					</span>
				) : null}
			</div>
			{body}
			{generationError && !isGenerating ? (
				<div className="flex items-center gap-1 text-[11px] text-status-red">
					<RefreshCw size={12} /> {generationError}
				</div>
			) : null}
		</div>
	);
}
