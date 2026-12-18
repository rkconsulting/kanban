// Task-prompt seam for the task status protocol.
//
// The protocol block itself, and the reader that parses an agent's markers back out, live in
// `task-status-marker.ts`. This module decides *which* sessions get the block and *where* it goes:
// the native Cline session and the PTY adapters all take their prompt through
// `resolveTaskSessionPrompt`, so that rule exists once.

import { isHomeAgentSessionId } from "../core/home-agent-session";
import { prependTaskSkillPrompt, type TaskSkillPromptSkill } from "../prompts/task-skill-prompt";
import { hasTaskStatusProtocol, renderTaskStatusProtocol } from "./task-status-marker";

/**
 * Prepends the protocol block to a task prompt, so the user's own request stays the last thing the
 * agent reads. Empty prompts and prompts that already carry the block are returned unchanged, so
 * re-sends and trash restores never stack duplicates.
 */
export function prependTaskStatusProtocol(prompt: string): string {
	const trimmed = prompt.trim();
	if (!trimmed || hasTaskStatusProtocol(trimmed)) {
		return prompt;
	}
	return `${renderTaskStatusProtocol()}\n\n${trimmed}`;
}

/**
 * Prompt handed to the agent for a task session. Home sidebar sessions are chat, not tasks, so
 * they keep the user's prompt verbatim — instructing those would fight the person typing in the
 * panel.
 *
 * Order is deliberate: the protocol block, then the selected skill's instructions, then the
 * user's own request last. The skill sits above the request because it is the "how", while the
 * request is the "what" — and because a prompt whose last paragraph is the user's is the one the
 * agent answers.
 */
export function resolveTaskSessionPrompt(input: {
	taskId: string;
	prompt: string;
	skill?: TaskSkillPromptSkill | null;
}): string {
	if (isHomeAgentSessionId(input.taskId)) {
		return input.prompt;
	}
	const withSkill = input.skill ? prependTaskSkillPrompt(input.prompt, input.skill) : input.prompt;
	return prependTaskStatusProtocol(withSkill);
}
