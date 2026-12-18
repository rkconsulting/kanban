// The handoff widget: the follow-up tasks this call filed, with their live position.
//
// The tool message already carries the rows (project, title, link); the runtime pushes their
// status through `handoff.watchTasks`, because the target lives in another project and the origin
// browser never receives that workspace's frames. A spinner while the handed-off agent works, an
// amber "In review" when it stops for a human, and a green check only once the card is Done.
import { Check, Circle, Clock3, FolderGit2, Handshake, XCircle } from "lucide-react";
import { type ReactElement, useMemo } from "react";

import { parseToolMessageContent } from "@/components/detail-panels/cline-chat-message-utils";
import type { TaskHandoffPhase, TaskHandoffRow } from "@/components/detail-panels/task-handoff-widget-utils";
import {
	describeTaskHandoffPhase,
	readTaskHandoffOutcome,
	resolveTaskHandoffPhase,
} from "@/components/detail-panels/task-handoff-widget-utils";
import { cn } from "@/components/ui/cn";
import { CopyButton } from "@/components/ui/copy-button";
import { Spinner } from "@/components/ui/spinner";
import { buildProjectPathname } from "@/hooks/app-utils";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";
import { useHandoffTaskStatuses } from "@/hooks/use-handoff-task-status";

function PhaseIcon({ phase }: { phase: TaskHandoffPhase }): ReactElement {
	if (phase === "starting" || phase === "running") {
		return <Spinner size={14} className="shrink-0" />;
	}
	if (phase === "done") {
		return <Check size={14} strokeWidth={3} className="shrink-0 text-status-green" />;
	}
	if (phase === "waiting") {
		return <Clock3 size={14} className="shrink-0 text-status-orange" />;
	}
	if (phase === "failed") {
		return <XCircle size={14} className="shrink-0 text-status-red" />;
	}
	return <Circle size={14} className="shrink-0 text-text-tertiary" />;
}

function phaseClass(phase: TaskHandoffPhase): string {
	if (phase === "done") {
		return "text-status-green";
	}
	if (phase === "waiting" || phase === "failed") {
		return "text-status-orange";
	}
	if (phase === "running" || phase === "starting") {
		return "text-text-secondary";
	}
	return "text-text-tertiary";
}

function describeRowDetail(row: TaskHandoffRow, phase: TaskHandoffPhase): string {
	if (phase === "failed") {
		return row.startError ?? "The handed-off session failed.";
	}
	if (phase === "waiting") {
		return `Waiting for review in ${row.projectName || row.projectId}`;
	}
	if (phase === "done") {
		return `Done in ${row.projectName || row.projectId}`;
	}
	if (phase === "running") {
		return `Working in ${row.projectName || row.projectId}`;
	}
	if (phase === "starting") {
		return "Preparing its worktree and session…";
	}
	return row.autoStart ? "Queued to start." : "Auto-start is off for this project — open it to start.";
}

function TaskHandoffRowView({ row, phase }: { row: TaskHandoffRow; phase: TaskHandoffPhase }): ReactElement {
	const label = describeTaskHandoffPhase(phase);
	return (
		<li className="flex items-start gap-2" data-testid={`task-handoff-row-${row.taskId}`}>
			<span className="mt-0.5">
				<PhaseIcon phase={phase} />
			</span>
			<div className="min-w-0 flex-1">
				<div className="flex min-w-0 items-baseline gap-1.5">
					<a
						href={row.projectId ? buildProjectPathname(row.projectId) : "#"}
						target="_blank"
						rel="noreferrer"
						className="shrink-0 text-[11px] text-accent-2 underline"
						title={row.projectId}
					>
						<span className="inline-flex items-center gap-1">
							<FolderGit2 size={10} />
							{row.projectName || row.projectId}
						</span>
					</a>
					<a
						href={row.url}
						target="_blank"
						rel="noreferrer"
						className="truncate text-[13px] text-text-primary underline-offset-2 hover:underline"
						title={row.url}
					>
						{row.title}
					</a>
				</div>
				<div className="truncate text-[11px] text-text-secondary">{describeRowDetail(row, phase)}</div>
				{row.linkBackError ? (
					<div className="truncate text-[11px] text-status-orange">Not linked back: {row.linkBackError}</div>
				) : null}
			</div>
			<span className={cn("shrink-0 text-[11px]", phaseClass(phase))}>{label.label}</span>
			<CopyButton text={row.url} label="Copy task link" className="shrink-0" />
		</li>
	);
}

export function TaskHandoffWidget({ message }: { message: ClineChatMessage }): ReactElement {
	const parsed = useMemo(() => parseToolMessageContent(message.content), [message.content]);
	const outcome = useMemo(() => readTaskHandoffOutcome(parsed.output, parsed.error), [parsed.output, parsed.error]);
	const hasRows = (outcome?.tasks.length ?? 0) > 0;
	const { getStatus } = useHandoffTaskStatuses(outcome?.originTaskId ?? null, hasRows);
	const rows = outcome?.tasks ?? [];
	const phases = rows.map((row) => resolveTaskHandoffPhase(row, getStatus(row.taskId)));
	const allDone = phases.length > 0 && phases.every((phase) => phase === "done");
	const hasFailure = phases.some((phase) => phase === "failed") || outcome?.ok === false;

	return (
		<div
			className={cn(
				"w-full rounded-md border px-2.5 py-2",
				hasFailure
					? "border-status-red/50 bg-status-red/5"
					: allDone
						? "border-status-green/40 bg-status-green/5"
						: "border-border-bright bg-surface-2/40",
			)}
			data-testid="task-handoff-widget"
		>
			<div className="flex items-center gap-2">
				{!outcome ? (
					<Spinner size={14} className="shrink-0" />
				) : outcome.ok ? (
					<Handshake size={14} className="shrink-0 text-accent-2" />
				) : (
					<XCircle size={14} className="shrink-0 text-status-red" />
				)}
				<span className="min-w-0 truncate text-sm font-semibold text-text-primary">
					{!outcome
						? "Filing follow-up task…"
						: outcome.ok
							? `Filed ${rows.length} follow-up task${rows.length === 1 ? "" : "s"}`
							: "Handoff failed"}
				</span>
			</div>

			{hasRows ? (
				<div className="mt-0.5 text-xs text-text-secondary">
					{outcome?.autoStart
						? "Started automatically — the link opens it at any time."
						: "Auto-start is off for this project — open a link to start it."}
				</div>
			) : null}

			{hasRows ? (
				<ul className="mt-1.5 flex list-none flex-col gap-1 p-0">
					{rows.map((row, index) => (
						<TaskHandoffRowView key={row.taskId} row={row} phase={phases[index] ?? "queued"} />
					))}
				</ul>
			) : null}

			{outcome?.error ? <div className="mt-1 break-words text-xs text-status-red">{outcome.error}</div> : null}
		</div>
	);
}
