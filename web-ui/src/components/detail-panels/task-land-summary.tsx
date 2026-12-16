// The land's summary: the sections the agent wrote before landing, plus what Kanban observed.
//
// It unfolds inside the land's own transcript row, under the button that opens it. The landing is a
// job the transcript already reports (headline, checks, message), so a modal would detach the
// report from the tool call it describes. The sections describe an outcome, so the widget only
// offers this once the landing succeeded.
import type { ReactElement } from "react";

import type { TaskLandOutcome, TaskLandSections } from "./task-land-widget-utils";

function SummarySection({ title, body }: { title: string; body: string }): ReactElement {
	return (
		<div className="space-y-1">
			<div className="text-xs font-semibold uppercase tracking-wide text-text-tertiary">{title}</div>
			<div className="whitespace-pre-wrap break-words text-sm text-text-secondary">{body}</div>
		</div>
	);
}

export interface TaskLandSummaryProps {
	sections: TaskLandSections | null;
	outcome: TaskLandOutcome | null;
}

export function TaskLandSummary({ sections, outcome }: TaskLandSummaryProps): ReactElement {
	return (
		<div className="mt-2 space-y-3 rounded-sm border border-border bg-surface-1/60 px-2.5 py-2">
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
								className={entry.status === "fail" ? "text-xs text-status-red" : "text-xs text-status-orange"}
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
		</div>
	);
}
