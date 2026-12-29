// The full time breakdown: the measured buckets, the estimates marked with a tilde, and the two
// totals. Shared by the report dialog; the sidebar band shows it as a short text tooltip.
import type { ReactElement } from "react";

import type { RuntimeTaskTimeResponse } from "@/runtime/types";
import { formatDuration } from "@/utils/format-duration";

export function TaskTimeBreakdown({ data }: { data: RuntimeTaskTimeResponse | null }): ReactElement {
	return (
		<div className="flex flex-col gap-1">
			<div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[12px] text-text-secondary">
				<span title="Measured: the transcript viewer was open on this task (including the create task dialog)">
					Your focused time
				</span>
				<span className="text-right text-text-primary">{formatDuration(data?.timeFocussedMs ?? 0)}</span>
				<span title="Measured: from the turn's first model request to the end of the turn">Agent working time</span>
				<span className="text-right text-text-primary">{formatDuration(data?.agentTimeMs ?? 0)}</span>
				{data && data.inferredBetweenMs > 0 ? (
					<>
						<span title="Inferred: the gaps between two visits to this task, when they look like work">
							Between turns (inferred)
						</span>
						<span className="text-right text-text-primary">
							~{formatDuration(data.inferredBetweenMs)}
							<span className="text-text-tertiary"> · {data.inferredBetweenGaps} gaps</span>
						</span>
					</>
				) : null}
				{data?.estimatedPreMs != null ? (
					<>
						<span title="Estimated: work before this task existed (a bug report, a meeting)">
							Before the task (estimated)
						</span>
						<span className="text-right text-text-primary">~{formatDuration(data.estimatedPreMs)}</span>
					</>
				) : null}
				{data?.estimatedPostMs != null ? (
					<>
						<span title="Estimated: the deployment the work needs afterwards">After the task (estimated)</span>
						<span className="text-right text-text-primary">~{formatDuration(data.estimatedPostMs)}</span>
					</>
				) : null}
				<span>Manual positions</span>
				<span className="text-right text-text-primary">{formatDuration(data?.manualMs ?? 0)}</span>
				{data?.betweenTurn ? (
					<>
						<span>Reading between turns (estimate)</span>
						<span className="text-right text-text-tertiary">
							~{formatDuration(data.betweenTurn.meanMs)} / turn
						</span>
					</>
				) : null}
				<span className="font-medium text-text-secondary">Measured total</span>
				<span className="text-right font-medium text-text-primary">{formatDuration(data?.totalMs ?? 0)}</span>
				{data && data.estimatedMs > 0 ? (
					<>
						<span>Estimates</span>
						<span className="text-right text-text-tertiary">~{formatDuration(data.estimatedMs)}</span>
					</>
				) : null}
			</div>
			{data?.estimatedReason ? (
				<div className="text-[11px] text-text-tertiary">Estimate: {data.estimatedReason}</div>
			) : null}
			{data?.doneAt ? (
				<div className="text-[11px] text-text-tertiary">
					Moved to Done on {new Date(data.doneAt).toLocaleDateString()} — the post-task estimate hangs on that
					moment.
				</div>
			) : null}
		</div>
	);
}
