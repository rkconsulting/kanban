// Task-prompt closer + marker parser for auto-continue.
//
// A finished agent turn and an out-of-turn agent look identical from the outside: the session
// just stops producing output. Rather than guessing, Kanban asks every task agent to close its
// turn with a `KANBAN_STATUS:` line. The marker is advisory — a missing marker always fails
// closed (see decide-auto-continue), so a chatty agent can never trap itself in a nudge loop.

import { isHomeAgentSessionId } from "../core/home-agent-session";

export const KANBAN_STATUS_MARKER = "KANBAN_STATUS";

export type KanbanTaskStatus = "complete" | "partial" | "blocked";

const TASK_STATUS_CLOSER_HEADING = "# Task status protocol";

// Agents sometimes wrap the status word in markdown (`` `complete` ``, `**complete**`).
// The backtick is written as an escape so this file stays template-literal safe.
const BACKTICK = "\u0060";
const MARKDOWN_PADDING = `[${BACKTICK}'"*]*`;

const KANBAN_TASK_STATUS_VALUES: readonly KanbanTaskStatus[] = ["complete", "partial", "blocked"];

function isKanbanTaskStatus(value: string): value is KanbanTaskStatus {
	return KANBAN_TASK_STATUS_VALUES.includes(value as KanbanTaskStatus);
}

/** Instruction block appended to a task prompt, independent of the agent runtime. */
export function renderTaskStatusCloser(): string {
	return [
		TASK_STATUS_CLOSER_HEADING,
		"",
		"Kanban needs to know whether this task is finished. As the very last line of your final message each turn, write:",
		"",
		`${KANBAN_STATUS_MARKER}: complete`,
		"",
		"Use exactly one status word:",
		"- `complete` — the task is done and nothing is left for you to do.",
		"- `partial` — work remains and you know the next step.",
		"- `blocked` — you need information, access, or a decision only the user can provide.",
		"",
		"Report the status honestly and only once the turn's work is finished. Do not ask the user whether to continue: report `partial` and keep working.",
	].join("\n");
}

export function hasTaskStatusCloser(prompt: string): boolean {
	return prompt.includes(TASK_STATUS_CLOSER_HEADING);
}

/**
 * Appends the status closer to a task prompt. Empty prompts and prompts that already carry the
 * closer are returned unchanged, so re-sends and trash restores never stack duplicates.
 */
export function appendTaskStatusCloser(prompt: string): string {
	const trimmed = prompt.trim();
	if (!trimmed || hasTaskStatusCloser(trimmed)) {
		return prompt;
	}
	return `${trimmed}\n\n${renderTaskStatusCloser()}`;
}

/**
 * Prompt handed to the agent for a task session. Home sidebar sessions are chat, not tasks, so
 * they keep the user's prompt verbatim — nudging those would fight the person typing in the panel.
 */
export function resolveTaskSessionPrompt(input: { taskId: string; prompt: string }): string {
	if (isHomeAgentSessionId(input.taskId)) {
		return input.prompt;
	}
	return appendTaskStatusCloser(input.prompt);
}

/**
 * Extracts the status marker from an agent message. Tolerates case, markdown emphasis and extra
 * spacing; the last marker wins because agents report status after their summary.
 */
export function parseTaskStatusMarker(text: string | null | undefined): KanbanTaskStatus | null {
	if (!text) {
		return null;
	}
	const pattern = new RegExp(`${KANBAN_STATUS_MARKER}\\s*:\\s*${MARKDOWN_PADDING}([A-Za-z]+)`, "gi");
	let latest: KanbanTaskStatus | null = null;
	for (const match of text.matchAll(pattern)) {
		const candidate = match[1]?.toLowerCase() ?? "";
		if (isKanbanTaskStatus(candidate)) {
			latest = candidate;
		}
	}
	return latest;
}
