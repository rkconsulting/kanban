// When a finished session should move its card into Review.
//
// A turn that stopped waiting for a person is not the same as work ready to review. The clearest
// case is a plan: the plan-only launch turn and a plan-mode session both stop so a plan can be
// read, and moving the card to Review for that claimed the work was ready, fired the
// ready-for-review notification and invited a review of nothing. The runtime settles those turns as
// `idle`, and this is the belt-and-braces check for a summary that says `awaiting_review` anyway
// (a persisted turn, another build's summary).
import type { RuntimeTaskSessionSummary } from "@/runtime/types";

export function isPlanTurnSummary(summary: Pick<RuntimeTaskSessionSummary, "mode" | "planOnlyTurn">): boolean {
	return summary.planOnlyTurn === true || summary.mode === "plan";
}

export function shouldMoveSessionToReview(
	summary: Pick<RuntimeTaskSessionSummary, "mode" | "planOnlyTurn" | "state">,
	columnId: string | null,
): boolean {
	return columnId === "in_progress" && summary.state === "awaiting_review" && !isPlanTurnSummary(summary);
}
