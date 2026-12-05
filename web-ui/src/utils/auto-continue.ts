// What the auto-continue pill says about a task.
//
// Auto-continue is invisible by construction: it either nudges the agent (which looks like the
// agent continuing) or does nothing at all. That made "the agent said it had work left and Kanban
// did not nudge" impossible to report, let alone debug. The runtime therefore records every
// decision on the session summary (`lastAutoContinueDecision`) and the agent's own
// `KANBAN_STATUS:` claim next to it (`reportedKanbanStatus`); this module turns the pair into the
// one line the pill shows.

import type { RuntimeTaskSessionSummary } from "@/runtime/types";

export interface AutoContinueDisplay {
	label: string;
	/** `nudged` is the amber "Kanban stepped in" pill; `stopped` is the muted "it didn't" pill. */
	tone: "nudged" | "stopped";
	tooltip: string;
}

/**
 * One line per stop reason the runtime can report. Anything not listed (a judge verdict, a
 * `judge_failed: …` detail) falls through to the raw text, so a new reason is never swallowed.
 */
const STOP_REASON_LABELS: Record<string, string> = {
	disabled: "auto-continue is switched off",
	cancelled: "the turn was cancelled",
	external_session: "the session is not one Kanban drove",
	plan_mode: "the agent only produced a plan",
	session_not_idle: "the session was still working",
	missing_status: "the agent reported no status",
	status_complete: "the agent reported the task complete",
	status_blocked: "the agent reported itself blocked",
	stalled: "the turn produced no new checkpoint",
	budget_exhausted: "the nudge budget is spent",
	evaluate_failed: "the decision call failed",
};

export function describeAutoContinueReason(reason: string): string {
	const key = reason.trim().toLowerCase();
	return STOP_REASON_LABELS[key] ?? reason.trim();
}

const CLAIM_LABELS: Record<string, string> = {
	complete: "complete",
	partial: "work left (partial)",
	blocked: "blocked",
};

function buildTooltip(summary: RuntimeTaskSessionSummary): string {
	const lines: string[] = [];
	const count = summary.autoContinueCount ?? 0;
	const decision = summary.lastAutoContinueDecision ?? null;
	const claim = summary.reportedKanbanStatus ?? null;

	lines.push(
		count > 0
			? `Kanban nudged this task ${count}× after the agent stopped mid-task.`
			: "Kanban did not nudge the last finished turn.",
	);
	if (claim) {
		lines.push(`Agent reported: ${CLAIM_LABELS[claim] ?? claim}`);
	}
	if (decision) {
		const source = decision.source === "judge" ? "judge" : "heuristic";
		lines.push(`Last decision: ${describeAutoContinueReason(decision.reason)} (${source})`);
	}
	if (decision?.error) {
		lines.push(`Error: ${decision.error}`);
	}
	return lines.join("\n");
}

/**
 * The pill's content, or null when there is nothing worth showing. A stop is only interesting when
 * the agent said work remained — that is the case the user cannot otherwise see. Showing "no nudge"
 * on every completed card would bury it.
 */
export function resolveAutoContinueDisplay(
	summary: RuntimeTaskSessionSummary | null | undefined,
): AutoContinueDisplay | null {
	if (!summary) {
		return null;
	}
	const count = summary.autoContinueCount ?? 0;
	if (count > 0) {
		return { label: `Auto-continue ×${count}`, tone: "nudged", tooltip: buildTooltip(summary) };
	}
	const decision = summary.lastAutoContinueDecision;
	if (decision?.action === "stop" && summary.reportedKanbanStatus === "partial") {
		return { label: "No nudge", tone: "stopped", tooltip: buildTooltip(summary) };
	}
	return null;
}
