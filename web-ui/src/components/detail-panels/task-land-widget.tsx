// The land widget: a `task_land` tool call rendered as the job it is.
//
// The land runs inside Kanban with no shell budget, so the transcript is where a waiting human
// watches it. The widget reads the tool call it is already given — the agent's sections in the
// input, the facts in the output, live progress on the message meta — and needs no fetch of its own.
import { Check, ChevronDown, ChevronUp, FileText, TriangleAlert, XCircle } from "lucide-react";
import { type ReactElement, useEffect, useMemo, useRef, useState } from "react";
import { parseToolMessageContent } from "@/components/detail-panels/cline-chat-message-utils";
import {
	resolveTaskLandActivePhase,
	resolveTestFileProgressPercent,
} from "@/components/detail-panels/task-land-phases";
import { TaskLandStepper } from "@/components/detail-panels/task-land-stepper";
import { TaskLandSummary } from "@/components/detail-panels/task-land-summary";
import {
	readTaskLandOutcome,
	readTaskLandSections,
	resolveTaskLandGitStatus,
	resolveTaskLandState,
} from "@/components/detail-panels/task-land-widget-utils";
import { GitStatusPill } from "@/components/shared/git-status-pill";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import { Spinner } from "@/components/ui/spinner";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";
import { formatElapsed } from "@/utils/format-elapsed";

function formatFiles(done: number, total: number | null): string {
	return total === null ? `${done} test files finished` : `${done}/${total} test files`;
}

export function TaskLandWidget({ message }: { message: ClineChatMessage }): ReactElement {
	const parsed = useMemo(() => parseToolMessageContent(message.content), [message.content]);
	const sections = useMemo(() => readTaskLandSections(parsed.input), [parsed.input]);
	const outcome = useMemo(() => readTaskLandOutcome(parsed.output, parsed.error), [parsed.output, parsed.error]);
	const progress = message.meta?.toolProgress ?? null;
	const state = resolveTaskLandState(outcome);
	const gitStatus = resolveTaskLandGitStatus(outcome);
	const activePhase = resolveTaskLandActivePhase(progress?.phase, outcome?.stage);
	const barPercent = resolveTestFileProgressPercent(progress?.filesDone ?? 0, progress?.filesTotal ?? null);
	const [summaryOpen, setSummaryOpen] = useState(false);
	const cardRef = useRef<HTMLDivElement | null>(null);
	const elapsed = progress ? formatElapsed(progress.elapsedMs) : null;
	// The sections describe an outcome, so they are only readable once the land produced one.
	const showSummary = state === "landed";

	// A land ends the turn, so its row usually sits at the bottom of the transcript: a report that
	// unfolds below the button would be born off-screen, and the click would read as a no-op. The
	// scroll targets the card, not the panel — aligning the card's top with the transcript's top is
	// what makes it read as one box sitting in the frame the top bar and sidebar leave.
	useEffect(() => {
		const element = cardRef.current;
		if (!summaryOpen || !element || typeof element.scrollIntoView !== "function") {
			return;
		}
		element.scrollIntoView({ block: "start" });
	}, [summaryOpen]);

	return (
		<div
			ref={cardRef}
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

			{/* The ladder is the readout while the land runs, and stays for a failure so the step it
			    stopped at is visible. A landed result needs no ladder: the ✓ and the checks say it. */}
			{state !== "landed" ? <TaskLandStepper activePhase={activePhase} state={state} /> : null}

			{state === "running" ? (
				<div className="mt-2 space-y-1">
					{barPercent !== null ? (
						<div className="flex items-center gap-2">
							<div className="h-1 min-w-0 flex-1 overflow-hidden rounded-sm bg-surface-3">
								<div
									className="h-full bg-status-green/60 transition-[width] duration-300"
									style={{ width: `${barPercent}%` }}
								/>
							</div>
							<span className="shrink-0 text-[11px] tabular-nums text-text-tertiary">
								{formatFiles(progress?.filesDone ?? 0, progress?.filesTotal ?? null)}
							</span>
						</div>
					) : null}
					{progress?.label ? <div className="truncate text-xs text-text-secondary">{progress.label}</div> : null}
					{progress?.detail ? (
						<div className="truncate font-mono text-[11px] text-text-tertiary">{progress.detail}</div>
					) : null}
				</div>
			) : null}

			{state !== "running" ? (
				<div className="mt-1 break-words text-xs text-text-secondary">
					{state === "failed" ? (outcome?.error ?? outcome?.message ?? "") : (outcome?.message ?? "")}
					{outcome?.conflictFiles.length ? (
						<span className="text-status-orange"> Conflicts: {outcome.conflictFiles.join(", ")}</span>
					) : null}
				</div>
			) : null}

			{showSummary || (state === "failed" && outcome?.stage) ? (
				<div className="mt-2 flex items-center gap-2">
					{showSummary ? (
						<Button
							size="xs"
							variant="subtle"
							icon={<FileText size={12} />}
							iconRight={summaryOpen ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
							aria-expanded={summaryOpen}
							onClick={() => setSummaryOpen((open) => !open)}
						>
							Summary
						</Button>
					) : null}
					{state === "failed" && outcome?.stage ? (
						<span className="inline-flex items-center gap-1 text-[11px] text-status-red">
							<TriangleAlert size={12} /> stopped at {outcome.stage}
						</span>
					) : null}
				</div>
			) : null}

			{showSummary && summaryOpen ? <TaskLandSummary sections={sections} outcome={outcome} /> : null}
		</div>
	);
}
