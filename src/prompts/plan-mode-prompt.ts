// Plan-mode preamble that wraps a task prompt for agents which cannot be started in plan mode by
// a flag, plus the display helper that hides it again.
//
// The native Cline session and the Kiro PTY adapter both send exactly these instructions, so the
// text lives here instead of being duplicated per adapter. It rides inside the prompt the agent
// receives (and the Cline SDK persists what it was handed), which is why the transcript has to
// strip it back out before rendering a user message.

const PLAN_MODE_INSTRUCTIONS = [
	"First, inspect the codebase and produce a clear implementation plan only.",
	"Do not modify files, do not use write tools, and do not implement anything yet.",
	"After you present the plan, ask for approval before making changes.",
] as const;

const PLAN_MODE_TASK_HEADER = "\n\nTask:\n";
const PLAN_MODE_FALLBACK = "Ask the user what they want planned if the task is unclear.";

/** The instructions exactly as the agent reads them, including the separating space. */
const PLAN_MODE_PREAMBLE = `${PLAN_MODE_INSTRUCTIONS.join(" ")} `;

/** Wraps a task prompt in the plan-mode instructions, leaving the user's request last. */
export function buildPlanModePrompt(prompt: string): string {
	const trimmedPrompt = prompt.trim();
	if (!trimmedPrompt) {
		return `${PLAN_MODE_PREAMBLE}${PLAN_MODE_FALLBACK}`;
	}
	return `${PLAN_MODE_PREAMBLE}${PLAN_MODE_TASK_HEADER}${trimmedPrompt}`;
}

/**
 * Removes the plan-mode preamble from a task prompt for display. Only a prompt Kanban wrapped
 * itself is rewritten — anything that does not start with the preamble is returned untouched.
 */
export function stripPlanModePrompt(text: string): string {
	if (!text || !text.startsWith(PLAN_MODE_PREAMBLE)) {
		return text;
	}
	const rest = text.slice(PLAN_MODE_PREAMBLE.length);
	if (!rest.startsWith(PLAN_MODE_TASK_HEADER)) {
		return rest.trim() === PLAN_MODE_FALLBACK ? "" : text;
	}
	return rest.slice(PLAN_MODE_TASK_HEADER.length).replace(/^\n+/u, "");
}
