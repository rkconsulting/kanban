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

export interface AutoContinueDisplayOptions {
	/**
	 * Composer diagnostics show every stop, including the ones the card deliberately hides (the
	 * agent reported `complete` / `blocked` / nothing at all). The card stays quiet because
	 * "not nudged" on every finished card would bury the one case it exists to report.
	 */
	includeQuietStops?: boolean;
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
	const trimmed = reason.trim();
	const key = trimmed.toLowerCase();
	const label = STOP_REASON_LABELS[key];
	if (label) {
		return label;
	}
	// A judge transport failure carries the provider's message as its detail.
	const judgeFailurePrefix = "judge_failed:";
	if (key.startsWith(judgeFailurePrefix)) {
		const detail = trimmed.slice(judgeFailurePrefix.length).trim();
		return detail.length > 0 ? `The judge could not be reached — ${detail}` : "The judge could not be reached";
	}
	return trimmed;
}

const CLAIM_LABELS: Record<string, string> = {
	complete: "complete",
	partial: "work left (partial)",
	blocked: "blocked",
};

/**
 * The full explanation of a task's last auto-continue decision, one line per fact. Shared by the
 * card tooltip and the composer diagnostics so the two can never disagree.
 */
export function describeAutoContinueDecision(summary: RuntimeTaskSessionSummary): string {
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
		if (typeof decision.judgeScore === "number") {
			lines.push(`Judge: P(finished) = ${decision.judgeScore.toFixed(3)}`);
		}
		if (decision.delivery === "sent") {
			lines.push("Nudge delivered to the session.");
		} else if (decision.delivery === "failed") {
			lines.push(`Nudge was not delivered${decision.deliveryError ? `: ${decision.deliveryError}` : "."}`);
		}
		// The reason already ends with the failure detail; only add a separate line when it differs.
		if (decision.error && !decision.reason.includes(decision.error)) {
			lines.push(`Error: ${decision.error}`);
		}
	}
	return lines.join("\n");
}

/**
 * The pill's content, or null when there is nothing worth showing. On a card a stop is only
 * interesting when the agent said work remained — that is the case the user cannot otherwise see.
 * The composer asks for `includeQuietStops` so every reason is inspectable there.
 */
export function resolveAutoContinueDisplay(
	summary: RuntimeTaskSessionSummary | null | undefined,
	options: AutoContinueDisplayOptions = {},
): AutoContinueDisplay | null {
	if (!summary) {
		return null;
	}
	const count = summary.autoContinueCount ?? 0;
	const tooltip = describeAutoContinueDecision(summary);
	if (count > 0) {
		return { label: `Auto-continue ×${count}`, tone: "nudged", tooltip };
	}
	const decision = summary.lastAutoContinueDecision;
	if (decision?.action !== "stop") {
		return null;
	}
	if (summary.reportedKanbanStatus === "partial") {
		return { label: "No nudge", tone: "stopped", tooltip };
	}
	return options.includeQuietStops ? { label: "Not nudged", tone: "stopped", tooltip } : null;
}
