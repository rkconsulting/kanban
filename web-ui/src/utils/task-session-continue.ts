// What the composer's Continue button sends, and when it is offered at all.
//
// Continue exists for a task whose last turn ended without the agent finishing it: a Pause, a
// runtime restart, a provider failure, a deliberate stop. It is deliberately narrow — a normally
// finished turn sits in `awaiting_review`, where the agent is waiting for the user and
// auto-continue owns the nudge decision, and a brand-new or `/clear`ed session has nothing to
// continue at all (see `hasTranscript` below).
import type { RuntimeTaskSessionSummary } from "@/runtime/types";

/** States whose last turn ended without the agent finishing. */
type ContinuableSessionState = "idle" | "failed" | "interrupted";

const CONTINUE_SESSION_STATES: readonly ContinuableSessionState[] = ["idle", "failed", "interrupted"];

/**
 * The prompt for a turn that stopped without finishing. Exported because a turn guard's
 * confirmation resumes with the same message: one wording for "carry on where you stopped", whether
 * the user pressed Continue or answered the guard's dialog.
 */
export const INTERRUPTED_TURN_CONTINUE_PROMPT = "Continue pls, your last turn was interrupted";

/** A failed turn stopped on an error rather than on a Pause. */
export const FAILED_TURN_CONTINUE_PROMPT = "Continue pls, your last turn failed — pick up where you stopped.";

const CONTINUE_TURN_PROMPTS: Record<ContinuableSessionState, string> = {
	// A Pause and a runtime restart both settle the summary to `idle`, so they share the wording.
	idle: INTERRUPTED_TURN_CONTINUE_PROMPT,
	interrupted: INTERRUPTED_TURN_CONTINUE_PROMPT,
	failed: FAILED_TURN_CONTINUE_PROMPT,
};

function isContinuableSessionState(state: RuntimeTaskSessionSummary["state"]): state is ContinuableSessionState {
	return (CONTINUE_SESSION_STATES as readonly string[]).includes(state);
}

/**
 * The prompt a Continue click (or Enter in the empty composer) sends, or `null` when the composer
 * must not offer Continue. `hasTranscript` is the second gate on purpose: a fresh session and a
 * `/clear`ed one both report `idle` with empty messages, and telling the agent its last turn was
 * interrupted when there never was one is exactly the lie this gate prevents.
 */
export function resolveContinueTurnPrompt(
	summary: RuntimeTaskSessionSummary | null | undefined,
	hasTranscript: boolean,
): string | null {
	if (!summary || !hasTranscript) {
		return null;
	}
	return isContinuableSessionState(summary.state) ? CONTINUE_TURN_PROMPTS[summary.state] : null;
}
