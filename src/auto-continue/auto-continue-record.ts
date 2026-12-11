// What the runtime records about one auto-continue decision.
//
// Both session implementations (the native Cline service and the PTY terminal manager) record
// decisions, so the summary patch is built here once. A `stop` is recorded as deliberately as a
// `continue`: "the agent stopped mid-task and Kanban did not nudge" is only answerable if the
// reason survives to the UI, and a decision nobody can see is indistinguishable from a dead loop.

import type { RuntimeTaskKanbanStatus, RuntimeTaskSessionState, RuntimeTaskSessionSummary } from "../core/api-contract";

export interface AutoContinueRecord {
	action: "continue" | "stop";
	/** Stop reason (`status_partial`, `plan_mode`, `judge_failed: …`) or the judge's verdict. */
	reason: string;
	source: "heuristic" | "judge";
	/** USD the decision call cost, when a judge ran and the provider reported a price. */
	costUsd: number | null;
	/** The judge's P(finished), when tier 1 ran. */
	judgeScore?: number | null;
	/** The agent's own claim the decision was made from. */
	marker?: RuntimeTaskKanbanStatus | null;
	/** Tier-0 inputs, so a stop can be explained without replaying the turn. */
	sessionState?: RuntimeTaskSessionState | null;
	planOnlyTurn?: boolean | null;
	nudgesUsed?: number | null;
	nudgeBudget?: number | null;
	/** Set when the evaluation itself failed rather than deciding, so a broken judge is visible. */
	error: string | null;
}

export interface AutoContinueDeliveryUpdate {
	delivered: boolean;
	/** `at` of the decision being acknowledged; a newer decision is left alone. */
	decisionAt?: number | null;
	error?: string | null;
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
			judgeScore: record.judgeScore ?? null,
			marker: record.marker ?? null,
			sessionState: record.sessionState ?? null,
			planOnlyTurn: record.planOnlyTurn ?? null,
			nudgesUsed: record.nudgesUsed ?? null,
			nudgeBudget: record.nudgeBudget ?? null,
			// A nudge is recorded before the client sends it; the delivery ack fills this in.
			delivery: null,
			deliveryError: null,
		},
	};
}

/**
 * Patch for the per-task "don't nudge this card again" switch.
 *
 * A separate field rather than a decision, because it is a standing instruction: it survives
 * turns, the nudge counter and every recorded decision, and it is the user's rather than the
 * loop's. `null` clears it back to "nudges allowed".
 */
export function buildAutoContinueSuppressionPatch(disabled: boolean): Partial<RuntimeTaskSessionSummary> {
	return { autoContinueDisabled: disabled };
}

/**
 * Patch that records whether the nudge actually reached the session.
 *
 * The decision is recorded at evaluation time, so a failed send used to look exactly like a
 * delivered nudge. `decisionAt` guards against a late ack from an older turn stamping a newer
 * decision.
 */
export function buildAutoContinueDeliveryPatch(
	summary: RuntimeTaskSessionSummary,
	update: AutoContinueDeliveryUpdate,
): Partial<RuntimeTaskSessionSummary> {
	const decision = summary.lastAutoContinueDecision;
	if (!decision) {
		return {};
	}
	if (typeof update.decisionAt === "number" && decision.at !== update.decisionAt) {
		return {};
	}
	return {
		lastAutoContinueDecision: {
			...decision,
			delivery: update.delivered ? "sent" : "failed",
			deliveryError: update.delivered ? null : (update.error ?? null),
		},
	};
}
