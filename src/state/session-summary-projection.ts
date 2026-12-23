// The persisted shape of a settled session summary.
//
// `sessions.json` holds every card's summary in one file, and the browser parses the whole record
// on every project switch. A settled entry used to carry the agent's last message twice —
// `latestHookActivity.activityText` and `.finalMessage` are the same multi-kilobyte text — plus a
// long tool-input summary, which on a mature board is the difference between a 5 MB file and a
// couple of hundred kilobytes.
//
// What a surface actually renders of a settled entry is bounded: the card's activity line (one
// clamped line), the cost badge, the git / review chips, the warning, the guard question and the
// timings. Everything here is therefore a *bounded* copy of the prose it keeps, and nothing a
// renderer reads is dropped.
//
// Live states keep the full record on purpose: a running turn's activity text is what the composer
// line and the card show while the turn is live, and auto-continue reads the *raw* final message at
// the turn boundary.

import type { RuntimeTaskHookActivity, RuntimeTaskSessionSummary } from "../core/api-contract";

/**
 * Longest prose a settled entry keeps. A card's activity line is clamped to one row (≈120
 * characters in the card's width) and a browser notification body is shorter still, so this is
 * already generous.
 */
export const SETTLED_ACTIVITY_PREVIEW_CHARS = 160;

const SETTLED_SESSION_STATES: ReadonlySet<RuntimeTaskSessionSummary["state"]> = new Set([
	"interrupted",
	"awaiting_review",
]);

/**
 * A summary that describes a *finished* turn rather than one in flight. These are the only entries
 * that are projected and the only ones the prune pass may ever drop.
 */
export function isSettledSessionState(state: RuntimeTaskSessionSummary["state"]): boolean {
	return SETTLED_SESSION_STATES.has(state);
}

/**
 * Whether this entry may be persisted in its projected shape. A guard question is excluded: the
 * runtime stopped the turn and the modal the user answers shows the tool detail the guard recorded.
 */
export function shouldProjectSessionSummary(summary: RuntimeTaskSessionSummary): boolean {
	if (!isSettledSessionState(summary.state)) {
		return false;
	}
	return !summary.pendingGuard;
}

export function truncateSessionPreview(
	value: string | null | undefined,
	limit = SETTLED_ACTIVITY_PREVIEW_CHARS,
): string | null {
	if (value === null || value === undefined) {
		return null;
	}
	if (value.length <= limit) {
		return value;
	}
	return `${value.slice(0, limit - 1).trimEnd()}…`;
}

function projectHookActivity(activity: RuntimeTaskHookActivity | null | undefined): RuntimeTaskHookActivity | null {
	if (!activity) {
		return null;
	}
	return {
		...activity,
		activityText: truncateSessionPreview(activity.activityText),
		finalMessage: truncateSessionPreview(activity.finalMessage),
		toolInputSummary: truncateSessionPreview(activity.toolInputSummary),
	};
}

function isAlreadyProjectedHookActivity(activity: RuntimeTaskHookActivity): boolean {
	return (
		(activity.activityText?.length ?? 0) <= SETTLED_ACTIVITY_PREVIEW_CHARS &&
		(activity.finalMessage?.length ?? 0) <= SETTLED_ACTIVITY_PREVIEW_CHARS &&
		(activity.toolInputSummary?.length ?? 0) <= SETTLED_ACTIVITY_PREVIEW_CHARS
	);
}

/**
 * The settled shape of one summary.
 *
 * Returning the same object when it is already compact matters: the caller uses identity to decide
 * whether the file has to be rewritten at all, and a rewrite of a 5 MB file on every board save is
 * exactly what this is here to avoid.
 */
export function projectSessionSummary(summary: RuntimeTaskSessionSummary): RuntimeTaskSessionSummary {
	if (!shouldProjectSessionSummary(summary)) {
		return summary;
	}
	const activity = summary.latestHookActivity;
	if (!activity || isAlreadyProjectedHookActivity(activity)) {
		return summary;
	}
	return {
		...summary,
		// The warning stays whole: it is the one string a settled card still renders in full, and it
		// is a sentence, not a transcript.
		latestHookActivity: projectHookActivity(activity),
	};
}

/** Projection over a whole sessions record; unchanged entries keep their identity. */
export function projectWorkspaceSessions(
	sessions: Record<string, RuntimeTaskSessionSummary>,
): Record<string, RuntimeTaskSessionSummary> {
	let changed = false;
	const projected: Record<string, RuntimeTaskSessionSummary> = {};
	for (const [taskId, summary] of Object.entries(sessions)) {
		const next = projectSessionSummary(summary);
		projected[taskId] = next;
		if (next !== summary) {
			changed = true;
		}
	}
	return changed ? projected : sessions;
}
