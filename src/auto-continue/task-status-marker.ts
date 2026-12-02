// Task-prompt protocol block + marker parsers for the task status protocol.
//
// A finished agent turn and an out-of-turn agent look identical from the outside: the session
// just stops producing output. Rather than guessing, Kanban asks every task agent to close its
// turn with two lines — `GIT_STATUS:` (is the work published?) and `KANBAN_STATUS:` (is anything
// left to do?). The markers are advisory: a missing `KANBAN_STATUS` always fails closed (see
// decide-auto-continue) so a chatty agent can never trap itself in a nudge loop, and a missing
// `GIT_STATUS` only hides the publication badge.
//
// The instruction block is prepended to the task prompt, so the user's own request stays the last
// thing the agent reads. It is Kanban talking, not the user, so the transcript strips it back out
// again (see stripTaskStatusProtocol).

import type { RuntimeTaskGitStatus } from "../core/api-contract";
import { isHomeAgentSessionId } from "../core/home-agent-session";

export const KANBAN_STATUS_MARKER = "KANBAN_STATUS";
export const GIT_STATUS_MARKER = "GIT_STATUS";

export type KanbanTaskStatus = "complete" | "partial" | "blocked";

const TASK_STATUS_PROTOCOL_HEADING = "# Task status protocol";
const TASK_STATUS_PROTOCOL_LAST_LINE =
	"Report both honestly and only once the turn's work is finished. Do not ask the user whether to continue: report `partial` and keep working.";

// Agents sometimes wrap the status word in markdown (`` `complete` ``, `**complete**`).
// The backtick is written as an escape so this file stays template-literal safe.
const BACKTICK = "\u0060";
const MARKDOWN_PADDING = `[${BACKTICK}'"*]*`;

const KANBAN_TASK_STATUS_VALUES: readonly KanbanTaskStatus[] = ["complete", "partial", "blocked"];

function isKanbanTaskStatus(value: string): value is KanbanTaskStatus {
	return KANBAN_TASK_STATUS_VALUES.includes(value as KanbanTaskStatus);
}

/** Instruction block prepended to a task prompt, independent of the agent runtime. */
export function renderTaskStatusProtocol(): string {
	return [
		TASK_STATUS_PROTOCOL_HEADING,
		"",
		"Kanban needs to know whether this task is finished and whether its work is published. As the very last lines of your final message each turn, write:",
		"",
		`${GIT_STATUS_MARKER}: pushed`,
		`${KANBAN_STATUS_MARKER}: complete`,
		"",
		`Use exactly one ${GIT_STATUS_MARKER} word — did you publish the work?`,
		"- `uncommitted` — the task worktree still holds changes you have not committed.",
		"- `committed` — your work is committed on the task branch, but not pushed yet.",
		"- `pushed` — your work is committed and pushed to `origin`.",
		"",
		`Use exactly one ${KANBAN_STATUS_MARKER} word — is anything left for you to do?`,
		"- `complete` — the task is done and nothing is left for you to do.",
		"- `partial` — work remains and you know the next step.",
		"- `blocked` — you need information, access, or a decision only the user can provide.",
		"",
		TASK_STATUS_PROTOCOL_LAST_LINE,
	].join("\n");
}

export function hasTaskStatusProtocol(prompt: string): boolean {
	return prompt.includes(TASK_STATUS_PROTOCOL_HEADING);
}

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
 */
export function resolveTaskSessionPrompt(input: { taskId: string; prompt: string }): string {
	if (isHomeAgentSessionId(input.taskId)) {
		return input.prompt;
	}
	return prependTaskStatusProtocol(input.prompt);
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

const GIT_STATUS_ALIASES: Record<string, RuntimeTaskGitStatus> = {
	uncommitted: "uncommitted",
	dirty: "uncommitted",
	pending: "uncommitted",
	"not committed": "uncommitted",
	"not yet committed": "uncommitted",
	committed: "committed",
	"committed locally": "committed",
	pushed: "pushed",
	"committed and pushed": "pushed",
	"committed + pushed": "pushed",
	"pushed to origin": "pushed",
};

/** Agents phrase the answer loosely ("not yet committed", "`committed + pushed`"). */
function normalizeGitStatusValue(raw: string): string {
	return raw
		.toLowerCase()
		.replace(/[`*'"_.:,!?]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
}

/**
 * Extracts the publication marker from an agent message: did the work get committed, and was it
 * pushed? Tolerates case, markdown emphasis, spacing and the loose phrasings agents reach for
 * instead of the protocol word. The last marker wins; an answer we cannot read reports null, which
 * hides the badge rather than guessing at the worktree state.
 */
export function parseGitStatusMarker(text: string | null | undefined): RuntimeTaskGitStatus | null {
	if (!text) {
		return null;
	}
	const pattern = new RegExp(`${GIT_STATUS_MARKER}\\s*:\\s*${MARKDOWN_PADDING}([^\\n${BACKTICK}]*)`, "gi");
	let latest: RuntimeTaskGitStatus | null = null;
	for (const match of text.matchAll(pattern)) {
		const raw = match[1] ?? "";
		// `GIT_STATUS: pushed KANBAN_STATUS: complete` on one line: the value ends where the
		// next marker starts.
		const nextMarkerIndex = raw.search(/KANBAN_STATUS|GIT_STATUS/iu);
		const value = normalizeGitStatusValue(nextMarkerIndex > 0 ? raw.slice(0, nextMarkerIndex) : raw);
		const status = GIT_STATUS_ALIASES[value];
		if (status) {
			latest = status;
		}
	}
	return latest;
}

// A protocol trailer line, including the bullet or markdown emphasis an agent may wrap it in.
const STATUS_MARKER_LINE_PATTERN = new RegExp(
	`^\\s*(?:[-*+>]\\s*)?${MARKDOWN_PADDING}\\s*(?:${KANBAN_STATUS_MARKER}|${GIT_STATUS_MARKER})\\s*${MARKDOWN_PADDING}\\s*:`,
	"iu",
);

const HAS_STATUS_MARKER_PATTERN = new RegExp(`${KANBAN_STATUS_MARKER}|${GIT_STATUS_MARKER}`, "iu");

/**
 * Drops the `GIT_STATUS:` / `KANBAN_STATUS:` trailer from agent text for display. The markers are
 * Kanban bookkeeping — auto-continue reads them off the raw final message and the session summary
 * carries the parsed values — so the transcript does not need to show them to the user.
 */
export function stripTaskStatusMarkers(text: string): string {
	if (!text || !HAS_STATUS_MARKER_PATTERN.test(text)) {
		return text;
	}
	const lines = text.split("\n");
	const keptLines = lines.filter((line) => !STATUS_MARKER_LINE_PATTERN.test(line));
	if (keptLines.length === lines.length) {
		return text;
	}
	return keptLines.join("\n").replace(/\s+$/u, "");
}

function normalizeStrippedText(text: string): string {
	return text.replace(/^\n+/u, "").replace(/\s+$/u, "");
}

/**
 * Drops the protocol block from a task prompt for display. Kanban prepends the block to the prompt,
 * and the Cline SDK persists the prompt it was handed, so a transcript can also hold the block
 * appended (older sessions) — both shapes are cut, and only the user's own words survive.
 */
export function stripTaskStatusProtocol(text: string): string {
	if (!text || !hasTaskStatusProtocol(text)) {
		return text;
	}
	const block = renderTaskStatusProtocol();
	const blockIndex = text.indexOf(block);
	if (blockIndex >= 0) {
		const withoutBlock = `${text.slice(0, blockIndex)}${text.slice(blockIndex + block.length)}`;
		return normalizeStrippedText(withoutBlock);
	}
	// Fallback for a block whose inner text drifted: cut heading line through its closing line.
	const lines = text.split("\n");
	const startIndex = lines.findIndex((line) => line.trim() === TASK_STATUS_PROTOCOL_HEADING);
	if (startIndex < 0) {
		return text;
	}
	const endIndex = lines.findIndex(
		(line, index) => index > startIndex && line.trim() === TASK_STATUS_PROTOCOL_LAST_LINE,
	);
	if (endIndex < 0) {
		return text;
	}
	return normalizeStrippedText([...lines.slice(0, startIndex), ...lines.slice(endIndex + 1)].join("\n"));
}
