// The land widget: a `task_land` tool call rendered as the job it is.
//
// The land runs inside Kanban with no shell budget, so the transcript is where a waiting human
// watches it. The widget reads the tool call it is already given — the agent's sections in the
// input, the facts in the output, live progress on the message meta — and needs no fetch of its own.
import { Check, FileText, TriangleAlert, XCircle } from "lucide-react";
import { type ReactElement, useMemo, useState } from "react";
import { parseToolMessageContent } from "@/components/detail-panels/cline-chat-message-utils";
import {
	formatElapsed,
	readTaskLandOutcome,
	readTaskLandSections,
	resolveTaskLandGitStatus,
	resolveTaskLandPhaseState,
	resolveTaskLandState,
	TASK_LAND_PHASES,
} from "@/components/detail-panels/task-land-widget-utils";
import { GitStatusPill } from "@/components/shared/git-status-pill";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";

function formatFiles(done: number | null, total: number | null): string | null {
	if (done === null) {
		return null;
	}
	return total === null ? `${done} test files finished` : `${done}/${total} test files`;
}

function SummarySection({ title, body }: { title: string; body: string }): ReactElement {
	return (
		<div className="space-y-1">
			<div className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">{title}</div>
			<div className="whitespace-pre-wrap text-sm text-text-secondary">{body}</div>
		</div>
	);
}

export function TaskLandWidget({ message }: { message: ClineChatMessage }): ReactElement {
	const parsed = useMemo(() => parseToolMessageContent(message.content), [message.content]);
	const sections = useMemo(() => readTaskLandSections(parsed.input), [parsed.input]);
	const outcome = useMemo(() => readTaskLandOutcome(parsed.output, parsed.error), [parsed.output, parsed.error]);
	const progress = message.meta?.toolProgress ?? null;
	const state = resolveTaskLandState(outcome);
	const gitStatus = resolveTaskLandGitStatus(outcome);
	const [summaryOpen, setSummaryOpen] = useState(false);
	const files = formatFiles(progress?.filesDone ?? null, progress?.filesTotal ?? null);
	const elapsed = progress ? formatElapsed(progress.elapsedMs) : null;

	return (
		<div
			className={cn(
				"w-full rounded-md border px-2.5 py-2",
				state === "failed"
					? "border-status-red/50 bg-status-red/5"
					: state === "landed"
						? "border-status-green/40 bg-status-green/5"
						: "border-border-bright bg-surface-2/40",
			)}
		>
			<div className="flex items-center gap-2">
				{state === "running" ? (
					<Spinner size={14} className="shrink-0" />
				) : state === "landed" ? (
					<Check size={14} strokeWidth={3} className="shrink-0 text-status-green" />
				) : (
					<XCircle size={14} className="shrink-0 text-status-red" />
				)}
				<span className="min-w-0 truncate text-sm font-semibold text-text-primary">
					{sections?.headline || (state === "landed" ? "Task work landed" : "Landing task work")}
				</span>
				<span className="ml-auto flex shrink-0 items-center gap-2">
					{elapsed ? <span className="text-xs text-text-tertiary">{elapsed}</span> : null}
					<GitStatusPill
						status={gitStatus}
						title={
							gitStatus === "pushed"
								? "Kanban observed the work committed and pushed to origin."
								: "Kanban observed the work committed in the task worktree, not pushed yet."
						}
					/>
				</span>
			</div>
			{sections?.subtitle ? <div className="mt-0.5 text-xs text-text-secondary">{sections.subtitle}</div> : null}

			{state === "running" ? (
				<div className="mt-2 space-y-1">
					<div className="flex flex-wrap items-center gap-1.5">
						{TASK_LAND_PHASES.map((phase, index) => {
							const phaseState = resolveTaskLandPhaseState(index, progress?.phase ?? null, state);
							return (
								<span
									key={phase}
									className={cn(
										"rounded-sm px-1.5 py-0.5 text-[11px]",
										phaseState === "current"
											? "bg-accent/15 text-text-primary"
											: phaseState === "done"
												? "text-status-green"
												: "text-text-tertiary",
									)}
								>
									{phase}
								</span>
							);
						})}
						{files ? <span className="text-[11px] text-text-tertiary">{files}</span> : null}
					</div>
					{progress?.filesDone != null && progress.filesTotal ? (
						<div className="h-1 w-full overflow-hidden rounded-sm bg-surface-3">
							<div
								className="h-full bg-status-green/50"
								style={{
									width: `${Math.min(100, Math.round((Math.min(progress.filesDone, progress.filesTotal) / progress.filesTotal) * 100))}%`,
								}}
							/>
						</div>
					) : null}
					{progress?.label ? <div className="truncate text-xs text-text-secondary">{progress.label}</div> : null}
					{progress?.detail ? (
						<div className="truncate font-mono text-[11px] text-text-tertiary">{progress.detail}</div>
					) : null}
				</div>
			) : (
				<div className="mt-1 text-xs text-text-secondary">
					{outcome?.error ?? outcome?.message ?? ""}
					{outcome?.conflictFiles.length ? (
						<span className="text-status-orange"> Conflicts: {outcome.conflictFiles.join(", ")}</span>
					) : null}
				</div>
			)}

			<div className="mt-2 flex items-center gap-2">
				<Button size="xs" variant="subtle" icon={<FileText size={12} />} onClick={() => setSummaryOpen(true)}>
					Summary
				</Button>
				{state === "failed" && outcome?.stage ? (
					<span className="inline-flex items-center gap-1 text-[11px] text-status-red">
						<TriangleAlert size={12} /> {outcome.stage}
					</span>
				) : null}
			</div>

			<Dialog open={summaryOpen} onOpenChange={setSummaryOpen} contentClassName="!max-w-2xl">
				<DialogHeader title={sections?.headline || "Landing summary"} />
				<DialogBody className="space-y-3">
					{outcome?.message ? <SummarySection title="Land" body={outcome.message} /> : null}
					{sections?.whatChanged ? <SummarySection title="What changed" body={sections.whatChanged} /> : null}
					{sections?.nextSteps ? (
						<SummarySection title="What you might do next" body={sections.nextSteps} />
					) : null}
					{sections?.acceptance ? (
						<SummarySection title="How to tell it is done" body={sections.acceptance} />
					) : null}
					{outcome?.review ? (
						<div className="space-y-1">
							<div className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">Review</div>
							<div className="text-sm text-text-secondary">{outcome.review.summary}</div>
							{outcome.review.checks
								.filter((entry) => entry.status !== "pass")
								.map((entry) => (
									<div
										key={entry.id}
										className={
											entry.status === "fail" ? "text-xs text-status-red" : "text-xs text-status-orange"
										}
									>
										{entry.message}
									</div>
								))}
						</div>
					) : null}
					{outcome?.outputTail.length ? (
						<div className="space-y-1">
							<div className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">Output</div>
							<pre className="max-h-48 overflow-auto rounded-sm bg-surface-0 p-2 font-mono text-[11px] text-text-secondary">
								{outcome.outputTail.join("\n")}
							</pre>
						</div>
					) : null}
				</DialogBody>
				<DialogFooter>
					<Button size="sm" variant="ghost" onClick={() => setSummaryOpen(false)}>
						Close
					</Button>
				</DialogFooter>
			</Dialog>
		</div>
	);
}
