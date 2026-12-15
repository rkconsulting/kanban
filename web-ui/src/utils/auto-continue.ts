// What the auto-continue badge says about a task.
//
// Auto-continue is otherwise invisible by construction: it either nudges the agent (which looks
// like the agent continuing) or does nothing at all. The runtime therefore records every decision
// on the session summary (`lastAutoContinueDecision`) and the agent's own `KANBAN_STATUS:` claim
// next to it (`reportedKanbanStatus`); this module turns the pair into the one line the badge shows.
//
// The badge reports two things only: that Kanban stepped in, and that it meant to step in and could
// not (a failed evaluation, an unreachable judge, an undelivered nudge). A clean stop — the agent
// said `complete` or `blocked`, said nothing at all, only planned, or the nudge budget is spent —
// is the expected outcome and renders nothing.

import type { RuntimeTaskSessionSummary } from "@/runtime/types";

export interface AutoContinueDisplay {
	label: string;
	/**
	 * The same state in the fewest glyphs. The card corner shares its width with the `✓✓` git mark
	 * and the cost pill, so only the count state needs shrinking — `Nudge failed` / `Nudges off` are
	 * already the whole meaning and keep their wording.
	 */
	shortLabel: string;
	/**
	 * `nudged` is the amber "Kanban stepped in" chip, `error` the red "it tried and failed" one, and
	 * `disabled` the muted "you switched this off" one — shown so the switch can be found and undone.
	 */
	tone: "nudged" | "error" | "disabled";
	tooltip: string;
}

/**
 * One line per stop reason the runtime can report. Anything not listed (a judge verdict, a
 * `judge_failed: …` detail) falls through to the raw text, so a new reason is never swallowed.
 */
const STOP_REASON_LABELS: Record<string, string> = {
	disabled: "auto-continue is switched off",
	disabled_by_user: "you switched nudges off for this task",
	cancelled: "the turn was cancelled",
	external_session: "the session is not one Kanban drove",
	plan_mode: "the agent only produced a plan",
	session_not_idle: "the session was still working",
	missing_status: "the agent reported no status",
	status_complete: "the agent reported the task complete",
	status_blocked: "the agent reported itself blocked",
	awaiting_decision: "the agent is waiting on a decision from you",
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

/** What the badge says when the loop tried to act and could not. Kept topical and short. */
export const AUTO_CONTINUE_ERROR_LABEL = "Nudge failed";

/**
 * Why the last decision produced no nudge even though Kanban meant to act: a failed evaluation, an
 * unreachable judge (an outage, an expired key, a rate limit), or a nudge that never reached the
 * session. A clean stop is deliberately *not* an error — the agent reporting `complete` / `blocked`
 * / nothing at all is the expected case and must stay quiet.
 */
export function resolveAutoContinueError(
	decision: RuntimeTaskSessionSummary["lastAutoContinueDecision"] | null | undefined,
): string | null {
	if (!decision) {
		return null;
	}
	if (decision.delivery === "failed") {
		return decision.deliveryError ?? "The nudge could not be delivered to the session.";
	}
	return decision.error ?? null;
}

/** Shown while the user's own per-task switch is on, so the switch stays findable and reversible. */
export const AUTO_CONTINUE_DISABLED_LABEL = "Nudges off";

/**
 * The badge's content, or null when there is nothing worth showing.
 *
 * Three states render: the user switched this task's nudges off (muted — it is their setting, and
 * hiding it would leave no way back), an actual nudge (amber), and a nudge Kanban meant to send but
 * could not (red). A clean stop renders nothing at all on either surface — "no nudge" on every
 * finished card was noise, and the thorough version of that story belongs in Settings, not next to
 * the send button.
 *
 * Order matters: the switch wins over an older failure (it is the user's current instruction, and
 * the click that set it must be visible immediately), and a failure wins over the count because
 * "it tried and failed" is the thing the badge exists for. The tooltip always carries the rest.
 */
export function resolveAutoContinueDisplay(
	summary: RuntimeTaskSessionSummary | null | undefined,
): AutoContinueDisplay | null {
	if (!summary) {
		return null;
	}
	const tooltip = describeAutoContinueDecision(summary);
	// The switch and the failure are already short words; only the count has a verbose form.
	if (summary.autoContinueDisabled === true) {
		return {
			label: AUTO_CONTINUE_DISABLED_LABEL,
			shortLabel: AUTO_CONTINUE_DISABLED_LABEL,
			tone: "disabled",
			tooltip,
		};
	}
	if (resolveAutoContinueError(summary.lastAutoContinueDecision)) {
		return { label: AUTO_CONTINUE_ERROR_LABEL, shortLabel: AUTO_CONTINUE_ERROR_LABEL, tone: "error", tooltip };
	}
	const count = summary.autoContinueCount ?? 0;
	if (count > 0) {
		return { label: `Auto-continue ×${count}`, shortLabel: `×${count}`, tone: "nudged", tooltip };
	}
	return null;
}
