// The land's summary: the sections the agent wrote before landing, plus what Kanban observed.
//
// It is only reachable once the work has landed — the sections describe an outcome, so showing
// them while the land is still running would describe something that has not happened yet.
import type { ReactElement } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogFooter, DialogHeader } from "@/components/ui/dialog";

import type { TaskLandOutcome, TaskLandSections } from "./task-land-widget-utils";

function SummarySection({ title, body }: { title: string; body: string }): ReactElement {
	return (
		<div className="space-y-1">
			<div className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">{title}</div>
			<div className="whitespace-pre-wrap text-sm text-text-secondary">{body}</div>
		</div>
	);
}

export interface TaskLandSummaryDialogProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	sections: TaskLandSections | null;
	outcome: TaskLandOutcome | null;
}

export function TaskLandSummaryDialog({
	open,
	onOpenChange,
	sections,
	outcome,
}: TaskLandSummaryDialogProps): ReactElement {
	return (
		<Dialog open={open} onOpenChange={onOpenChange} contentClassName="!max-w-2xl">
			<DialogHeader title={sections?.headline || "Landing summary"} />
			<DialogBody className="space-y-3">
				{outcome?.message ? <SummarySection title="Land" body={outcome.message} /> : null}
				{sections?.whatChanged ? <SummarySection title="What changed" body={sections.whatChanged} /> : null}
				{sections?.nextSteps ? <SummarySection title="What you might do next" body={sections.nextSteps} /> : null}
				{sections?.acceptance ? <SummarySection title="How to tell it is done" body={sections.acceptance} /> : null}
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
				<Button size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
					Close
				</Button>
			</DialogFooter>
		</Dialog>
	);
}
