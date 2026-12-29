// The task's tracked time, the extra positions for work the tracker cannot see, and the report.
//
// A report is never "final": it is generated out of band (no turn, no transcript entry), can be
// regenerated at any time, and its text can be edited and saved. The report language defaults to
// the global setting (Settings → Time tracking) and can be overridden for one report without
// touching that setting.
import { Timer } from "lucide-react";
import { type ReactElement, useEffect, useState } from "react";

import { TaskTimeBreakdown } from "@/components/task-time-breakdown";
import {
	emptyManualPositionRow,
	type ManualPositionRow,
	ManualPositionsEditor,
	toManualInputs,
	toManualRows,
} from "@/components/task-time-manual-positions";
import { TaskTimeReportBox } from "@/components/task-time-report-box";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { useTaskTime } from "@/hooks/use-task-time";
import { fetchTimeTrackingSettings } from "@/runtime/time-tracking-query";

type ReportLanguage = "en" | "de";

export interface TaskTimeDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	taskId: string;
	workspaceId: string | null;
	/** Defaults to the runtime setting when omitted. */
	language?: ReportLanguage;
	/** Open-and-generate in one go (the Done card's "Generate time tracking report" button). */
	autoGenerate?: boolean;
}

function languageLabel(language: ReportLanguage): string {
	return language === "de" ? "Deutsch" : "English";
}

export function TaskTimeDialog({
	open,
	onOpenChange,
	taskId,
	workspaceId,
	language,
	autoGenerate = false,
}: TaskTimeDialogProps): ReactElement {
	const { data, isGenerating, isSavingReport, generate, saveReport } = useTaskTime(workspaceId, taskId, open);
	const [rows, setRows] = useState<ManualPositionRow[]>([]);
	const [rowsSeeded, setRowsSeeded] = useState(false);
	const [defaultLanguage, setDefaultLanguage] = useState<ReportLanguage>(language ?? "en");
	const [oneOffLanguage, setOneOffLanguage] = useState<ReportLanguage | null>(null);
	const [autoStarted, setAutoStarted] = useState(false);

	// The global default decides what "Generate report" writes unless this dialog overrides it.
	useEffect(() => {
		if (!open) {
			return;
		}
		let cancelled = false;
		void fetchTimeTrackingSettings()
			.then((settings) => {
				if (!cancelled) {
					setDefaultLanguage(settings.language);
				}
			})
			.catch(() => undefined);
		return () => {
			cancelled = true;
		};
	}, [open]);

	// Seed the editor from the saved positions once, so reopening the dialog shows what is stored.
	useEffect(() => {
		if (!open || rowsSeeded || !data) {
			return;
		}
		setRowsSeeded(true);
		setRows(toManualRows(data.manual));
	}, [open, rowsSeeded, data]);

	const effectiveLanguage = oneOffLanguage ?? language ?? defaultLanguage;

	const requestGeneration = (withLanguage: ReportLanguage | null) => {
		void generate({
			...(withLanguage ? { language: withLanguage } : {}),
			manual: toManualInputs(rows),
		});
	};

	// "Generate time tracking report" from the card opens the dialog and starts at once.
	useEffect(() => {
		if (!open || !autoGenerate || autoStarted || !data) {
			return;
		}
		setAutoStarted(true);
		if (!data.reportGenerating) {
			requestGeneration(oneOffLanguage);
		}
	}, [open, autoGenerate, autoStarted, data]);

	return (
		<Dialog open={open} onOpenChange={onOpenChange}>
			<DialogHeader title="Task time" icon={<Timer size={16} />} />
			<DialogBody className="flex flex-col gap-4">
				<TaskTimeBreakdown data={data} />
				<div className="flex items-end justify-between gap-2">
					<label className="flex flex-col gap-1 text-[11px] text-text-tertiary">
						Report language
						<select
							className="h-7 rounded-sm border border-border bg-surface-2 px-1.5 text-[12px] text-text-primary"
							value={oneOffLanguage ?? ""}
							onChange={(event) => {
								const value = event.target.value;
								setOneOffLanguage(value === "en" || value === "de" ? value : null);
							}}
							aria-label="Report language"
							data-testid="task-time-report-language"
						>
							<option value="">Default ({languageLabel(defaultLanguage)})</option>
							<option value="en">English</option>
							<option value="de">Deutsch</option>
						</select>
					</label>
					<span className="pb-1.5 text-right text-[11px] text-text-tertiary">
						Next report in {languageLabel(effectiveLanguage)} — a one-off choice; the default lives in Settings →
						Time tracking.
					</span>
				</div>
				<TaskTimeReportBox
					data={data}
					isGenerating={isGenerating}
					isSaving={isSavingReport}
					onSave={(markdown) => void saveReport(markdown)}
				/>
				<ManualPositionsEditor
					rows={rows}
					onAdd={() => setRows((current) => [...current, emptyManualPositionRow()])}
					onUpdate={(index, patch) =>
						setRows((current) =>
							current.map((row, rowIndex) => (rowIndex === index ? { ...row, ...patch } : row)),
						)
					}
					onRemove={(index) => setRows((current) => current.filter((_, rowIndex) => rowIndex !== index))}
				/>
			</DialogBody>
			<DialogFooter>
				<Button size="sm" variant="subtle" onClick={() => onOpenChange(false)}>
					Close
				</Button>
				<Button
					size="sm"
					variant="primary"
					disabled={isGenerating}
					onClick={() => requestGeneration(oneOffLanguage)}
					data-testid="task-time-generate-report"
				>
					Generate report
				</Button>
			</DialogFooter>
		</Dialog>
	);
}
