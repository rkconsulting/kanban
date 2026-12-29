// The open task's tracked time, in the detail sidebar.
//
// One row, two chips: `U:` is the user's measured focused time and `A:` the agent's working time.
// The full breakdown (focused, inferred between turns, pre-/post-task estimates, manual) lives in
// the chips' tooltip and in the report dialog — the band has to stay one row tall so the sidebar
// keeps its space for the card list.
//
// The tooltip is a native `title`, not the Radix `Tooltip`: this component renders inside the
// detail view, which tests mount without a `TooltipProvider`. Same reason `base-ref-label` and
// `copy-button` do it.
//
// The two buckets overlap on purpose: watching the agent work counts on both clocks, so they are
// never summed into one figure. The report the agent writes is where hours become billable.
import { Check, Clock3, FileText } from "lucide-react";
import { type ReactElement, useState } from "react";

import { TaskTimeDialog } from "@/components/task-time-dialog";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/pill";
import { useTaskTime } from "@/hooks/use-task-time";
import type { RuntimeTaskTimeResponse } from "@/runtime/types";
import { formatDuration } from "@/utils/format-duration";

export interface TaskTimeSectionProps {
	taskId: string;
	workspaceId: string | null;
	enabled: boolean;
}

/** The full breakdown the chips' tooltip shows, one `label: value` line per bucket. */
export function buildTaskTimeBreakdown(data: RuntimeTaskTimeResponse | null): string {
	const lines = [`Focused (viewer open): ${formatDuration(data?.timeFocussedMs ?? 0)}`];
	const inferredMs = data?.inferredBetweenMs ?? 0;
	if (inferredMs > 0) {
		lines.push(`Between turns (inferred): ~${formatDuration(inferredMs)}`);
	}
	if (data?.estimatedPreMs != null) {
		lines.push(`Before the task (estimated): ~${formatDuration(data.estimatedPreMs)}`);
	}
	if (data?.estimatedPostMs != null) {
		lines.push(`After the task (estimated): ~${formatDuration(data.estimatedPostMs)}`);
	}
	if ((data?.manualMs ?? 0) > 0) {
		lines.push(`Manual positions: ${formatDuration(data?.manualMs ?? 0)}`);
	}
	lines.push(`Agent working time: ${formatDuration(data?.agentTimeMs ?? 0)}`);
	lines.push(`Measured total: ${formatDuration(data?.totalMs ?? 0)}`);
	if ((data?.estimatedMs ?? 0) > 0) {
		lines.push(`Estimates: ~${formatDuration(data?.estimatedMs ?? 0)}`);
	}
	return lines.join("\n");
}

export function TaskTimeSection({ taskId, workspaceId, enabled }: TaskTimeSectionProps): ReactElement | null {
	const { data, isLoading } = useTaskTime(workspaceId, taskId, enabled);
	const [isReportOpen, setIsReportOpen] = useState(false);
	if (!enabled) {
		return null;
	}
	// The runtime setting can switch tracking off; the band then has nothing to say.
	if (data && !data.enabled) {
		return null;
	}

	const focusedMs = data?.timeFocussedMs ?? 0;
	const agentMs = data?.agentTimeMs ?? 0;

	return (
		// `shrink-0`: chrome above the card list, like the linked-checkouts band. One row only.
		<section className="shrink-0 border-b border-border bg-surface-1 px-3 py-1.5" data-testid="task-time-section">
			<div className="flex items-center gap-2">
				<div className="flex min-w-0 shrink-0 items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-text-tertiary">
					<Clock3 size={12} className="shrink-0" />
					<span className="truncate">Task time</span>
				</div>
				{isLoading && !data ? (
					<span className="mx-auto text-[11px] text-text-tertiary">Loading…</span>
				) : (
					<span
						className="mx-auto flex items-center gap-1"
						title={buildTaskTimeBreakdown(data)}
						data-testid="task-time-pills"
					>
						<Pill size="compact">U: {formatDuration(focusedMs)}</Pill>
						<Pill size="compact">A: {formatDuration(agentMs)}</Pill>
					</span>
				)}
				<Button size="sm" variant="ghost" icon={<FileText size={12} />} onClick={() => setIsReportOpen(true)}>
					Report
				</Button>
				{/* A generated report gets a quiet green check after the button, not a word beside it. */}
				{data?.report ? (
					<span
						className="shrink-0 text-status-green"
						title="A time report has been generated for this task"
						data-testid="task-time-report-check"
					>
						<Check size={12} />
					</span>
				) : null}
			</div>
			<TaskTimeDialog open={isReportOpen} onOpenChange={setIsReportOpen} taskId={taskId} workspaceId={workspaceId} />
		</section>
	);
}
