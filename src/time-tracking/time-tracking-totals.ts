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
 * `totalMs` adds the buckets that are *measured* — agent, focused user time, before-task, manual —
 * and deliberately leaves the between-turn reading out: it is a derived estimate and adding it
 * would count the same wall-clock minutes twice.
 */
export function resolveTaskTimeTotals(input: TaskTimeTotalsInput): RuntimeTaskTimeResponse {
	const agentTimeMs = Math.max(0, Math.trunc(input.agentTimeMs ?? 0));
	const manualMs = sumManualTimeMs(input.record.manual);
	return {
		taskId: input.taskId,
		enabled: input.enabled,
		agentTimeMs,
		userMs: input.record.userMs,
		beforeTaskMs: input.record.beforeTaskMs,
		manual: input.record.manual,
		manualMs,
		betweenTurn: input.betweenTurn,
		totalMs: agentTimeMs + input.record.userMs + input.record.beforeTaskMs + manualMs,
		report: input.report,
		finalizedAt: input.record.finalizedAt,
	};
}
