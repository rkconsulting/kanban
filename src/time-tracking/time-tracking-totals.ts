// The one place that turns a task's stored time into the numbers the UI shows.
//
// Pure on purpose: the readout, the report prompt and the tests all derive from here, so the
// dialog and the agent can never be looking at different totals.
import type {
	RuntimeTaskTimeBetweenTurn,
	RuntimeTaskTimeManualEntry,
	RuntimeTaskTimeRecord,
	RuntimeTaskTimeReport,
	RuntimeTaskTimeResponse,
} from "../core/api-contract";
import { resolveFocusGaps, sumInferredGaps } from "./time-tracking-focus-gaps";
import { isReportGenerating } from "./time-tracking-report-generation";

export function sumManualTimeMs(manual: readonly RuntimeTaskTimeManualEntry[]): number {
	return manual.reduce((sum, entry) => sum + Math.max(0, entry.ms), 0);
}

export interface TaskTimeTotalsInput {
	taskId: string;
	enabled: boolean;
	agentTimeMs: number | null | undefined;
	record: RuntimeTaskTimeRecord;
	betweenTurn: RuntimeTaskTimeBetweenTurn | null;
	report: RuntimeTaskTimeReport | null;
}

/**
 * `totalMs` adds the buckets that are *measured* — agent, focused user time, manual — and leaves
 * the estimates out: the inferred between-session time, the pre-/post-task estimates and the
 * reading estimate are each a guess about the same wall-clock minutes, so adding them would
 * double-count. They ride in `estimatedMs` so a surface can show them labelled as estimates.
 */
export function resolveTaskTimeTotals(input: TaskTimeTotalsInput): RuntimeTaskTimeResponse {
	const agentTimeMs = Math.max(0, Math.trunc(input.agentTimeMs ?? 0));
	const manualMs = sumManualTimeMs(input.record.manual);
	const inferred = sumInferredGaps(resolveFocusGaps(input.record.focusSessions), input.record.focusGapVerdicts);
	const estimatedPreMs = input.record.estimatedPreMs;
	const estimatedPostMs = input.record.estimatedPostMs;
	const totalMs = agentTimeMs + input.record.timeFocussedMs + manualMs;
	return {
		taskId: input.taskId,
		enabled: input.enabled,
		agentTimeMs,
		timeFocussedMs: input.record.timeFocussedMs,
		inferredBetweenMs: inferred.totalMs,
		inferredBetweenGaps: inferred.count,
		estimatedPreMs,
		estimatedPostMs,
		estimatedReason: input.record.estimatedReason,
		manual: input.record.manual,
		manualMs,
		betweenTurn: input.betweenTurn,
		totalMs,
		estimatedMs: inferred.totalMs + (estimatedPreMs ?? 0) + (estimatedPostMs ?? 0),
		doneAt: input.record.doneAt,
		report: input.report,
		reportGenerating: isReportGenerating(input.record.reportGeneratingSince),
		reportError: input.record.reportError ?? null,
		// A report is stale when the measured total moved since it was generated. The report's
		// `trackedMs` is the snapshot it was written against.
		reportStale: input.report !== null && input.report.trackedMs !== null && input.report.trackedMs !== totalMs,
	};
}
