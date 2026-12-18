// The open task's tracked time, in the detail sidebar.
//
// Two buckets, never one number: the agent's working time and the user's focused time genuinely
// overlap (watching the agent work counts on both clocks), so adding them would double-book the
// same minutes. The report the agent writes is where hours become billable.
import { Clock3, FileText } from "lucide-react";
import { type ReactElement, useState } from "react";

import { TaskTimeDialog } from "@/components/task-time-dialog";
import { Button } from "@/components/ui/button";
import { useTaskTime } from "@/hooks/use-task-time";
import { formatDuration } from "@/utils/format-duration";

export interface TaskTimeSectionProps {
	taskId: string;
	workspaceId: string | null;
	enabled: boolean;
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

	const agentMs = data?.agentTimeMs ?? 0;
	const userMs = data?.userMs ?? 0;
	const untracked = agentMs === 0 && userMs === 0 && (data?.manualMs ?? 0) === 0;
	const finalized = data?.finalizedAt ?? null;

	return (
		// `shrink-0`: chrome above the card list, like the linked-checkouts band.
		<section className="shrink-0 border-b border-border bg-surface-1 px-3 py-2" data-testid="task-time-section">
			<div className="mb-1.5 flex items-center justify-between gap-2">
				<div className="flex min-w-0 items-center gap-1.5 text-[11px] font-medium uppercase tracking-wide text-text-tertiary">
					<Clock3 size={12} />
					<span className="truncate">Time</span>
				</div>
				<Button size="sm" variant="ghost" icon={<FileText size={12} />} onClick={() => setIsReportOpen(true)}>
					Report
				</Button>
			</div>
			{isLoading && !data ? (
				<div className="text-[11px] text-text-tertiary">Loading…</div>
			) : untracked ? (
				<div className="text-[11px] text-text-tertiary">Not tracked yet.</div>
			) : (
				<div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-text-secondary">
					<span title="Wall time the agent spent working on its turns">
						agent <span className="text-text-primary">{formatDuration(agentMs)}</span>
					</span>
					<span title="Time this task was open in front of you (focused, visible)">
						you <span className="text-text-primary">{formatDuration(userMs)}</span>
					</span>
					{data && data.manualMs > 0 ? <span>+{formatDuration(data.manualMs)} manual</span> : null}
					{data?.betweenTurn ? (
						<span
							className="text-text-tertiary"
							title="Mean time between an agent turn ending and your next message"
						>
							~{formatDuration(data.betweenTurn.meanMs)} between turns
						</span>
					) : null}
					{finalized ? (
						<span className="text-status-green" title="A time report has been finalized for this task">
							report finalized
						</span>
					) : null}
				</div>
			)}
			<TaskTimeDialog open={isReportOpen} onOpenChange={setIsReportOpen} taskId={taskId} workspaceId={workspaceId} />
		</section>
	);
}
