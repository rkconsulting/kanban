// What the runtime records about one auto-continue decision.
//
// Both session implementations (the native Cline service and the PTY terminal manager) record
// decisions, so the summary patch is built here once. A `stop` is recorded as deliberately as a
// `continue`: "the agent stopped mid-task and Kanban did not nudge" is only answerable if the
// reason survives to the UI, and a decision nobody can see is indistinguishable from a dead loop.

import type { RuntimeTaskSessionSummary } from "../core/api-contract";

export interface AutoContinueRecord {
	action: "continue" | "stop";
	/** Stop reason (`status_partial`, `plan_mode`, `judge_failed: …`) or the judge's verdict. */
	reason: string;
	source: "heuristic" | "judge";
	/** USD the decision call cost, when a judge ran and the provider reported a price. */
	costUsd: number | null;
	/** Set when the evaluation itself failed rather than deciding, so a broken judge is visible. */
	error: string | null;
}

/**
 * Summary patch for one decision. The nudge counter and its spend only move on an actual nudge
 * (the task total in `utils/task-cost.ts` sums them), while `lastAutoContinueDecision` is always
 * stamped so every surface can explain the outcome.
 */
export function buildAutoContinueSummaryPatch(
	summary: RuntimeTaskSessionSummary,
	record: AutoContinueRecord,
): Partial<RuntimeTaskSessionSummary> {
	const nudged = record.action === "continue";
	return {
		...(nudged
			? {
					autoContinueCount: (summary.autoContinueCount ?? 0) + 1,
					autoContinueCostUsd: (summary.autoContinueCostUsd ?? 0) + Math.max(0, record.costUsd ?? 0),
				}
			: {}),
		lastAutoContinueDecision: {
			action: record.action,
			reason: record.reason,
			source: record.source,
			at: Date.now(),
			error: record.error,
		},
	};
}
