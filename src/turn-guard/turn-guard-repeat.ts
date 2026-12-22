// The repeat trigger of the turn guard: "is the agent going in circles?".
//
// Every agent-loop iteration is a separate model request, and what it *does* is a tool call whose
// name and input are visible to Kanban. A model that is stuck re-issues the same call with the same
// input, or alternates between two of them while its reasoning repeats — which is exactly what a
// session burning minutes on `editor README.md` / `run_commands …` looked like.
//
// So the signal is the tool call, not the prose: counting identical `(toolName, input)` pairs inside
// a short window catches a one-call loop *and* a two-call alternation (each of the two appears
// `threshold` times in the window), while a legitimately long task keeps changing what it calls.
//
// What this deliberately does not use: assistant text repetition (a legit reply can be similar
// twice), iteration count alone (a long task has many), and wall-clock (a slow model is not a loop).
// False positives are survivable by design: the stop is a Pause, and the user's confirmation
// resumes the same conversation.
/** How many recent calls the detector looks at. Small enough to forget an old loop. */
export const LOOP_SIGNATURE_WINDOW = 12;

export interface RepeatedToolCall {
	/** `toolName::inputSummary`, stable across iterations of the same call. */
	signature: string;
	/** The tool and its input summary, so the guard can name what repeated. */
	toolName: string | null;
	detail: string;
	/** How many times that signature occurred inside the window. */
	repeats: number;
}

/**
 * The comparable signature of one tool call, or `null` when there is nothing to compare (an
 * unnamed tool, or a call whose input cannot be summarised). A `null` signature is never counted:
 * "unknown tool, unknown input" repeated twelve times is not evidence of a loop.
 *
 * Both parts come from the same `getClineToolCallDisplay` that the activity line already uses, so the
 * loop detector and the card can never disagree about what "the same call" is.
 */
export function createToolCallSignature(toolName: string | null, inputSummary: string | null): string | null {
	const name = toolName?.trim() ?? "";
	const summary = inputSummary?.trim() ?? "";
	if (name.length === 0 || summary.length === 0) {
		return null;
	}
	return `${name}::${summary}`;
}

/** Appends one signature, keeping only the window the detector reads. */
export function pushToolCallSignature(
	history: readonly string[],
	signature: string,
	window = LOOP_SIGNATURE_WINDOW,
): string[] {
	const next = [...history, signature];
	return next.length > window ? next.slice(next.length - window) : next;
}

/**
 * Fires when the most recent call has already happened `threshold` times in the window. Called only
 * for a call that just started, so the count includes it.
 */
export function detectRepeatedToolCall(history: readonly string[], threshold: number): RepeatedToolCall | null {
	if (!Number.isFinite(threshold) || threshold < 2 || history.length === 0) {
		return null;
	}
	const signature = history[history.length - 1];
	if (!signature) {
		return null;
	}
	let repeats = 0;
	for (const entry of history) {
		if (entry === signature) {
			repeats += 1;
		}
	}
	if (repeats < threshold) {
		return null;
	}
	const separator = signature.indexOf("::");
	return {
		signature,
		toolName: separator < 0 ? null : signature.slice(0, separator),
		detail: separator < 0 ? signature : signature.slice(separator + 2),
		repeats,
	};
}
