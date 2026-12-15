// Protocol block + marker parsers for the task status protocol.
//
// A finished agent turn and an out-of-turn agent look identical from the outside: the session
// just stops producing output. Rather than guessing, Kanban asks every task agent to close its
// turn with two lines — `GIT_STATUS:` (is the work committed, and is it pushed?) and
// `KANBAN_STATUS:` (is anything left to do?). The markers are advisory: a missing `KANBAN_STATUS`
// always fails closed (see decide-auto-continue) so a chatty agent can never trap itself in a nudge
// loop, and a missing `GIT_STATUS` only hides the git badge.
//
// The wording deliberately says commit / push, never "publish": the agent mirrors the words it is
// asked with, and "did you publish the work?" had it answering "published" for work that was only
// committed — which is exactly what the `committed` word already means.
//
// The instruction block is prepended to the task prompt (`task-status-prompt.ts` owns that seam),
// so the user's own request stays the last thing the agent reads. It is Kanban talking, not the
// user, so the transcript strips it back out again (see stripTaskStatusProtocol).

import {
	type RuntimeTaskGitStatus,
	type RuntimeTaskKanbanStatus,
	runtimeTaskKanbanStatusSchema,
} from "../core/api-contract";

export const KANBAN_STATUS_MARKER = "KANBAN_STATUS";
export const GIT_STATUS_MARKER = "GIT_STATUS";

/** The status words are defined by the API contract, because the summary carries a report. */
export type KanbanTaskStatus = RuntimeTaskKanbanStatus;

const TASK_STATUS_PROTOCOL_HEADING = "# Task status protocol";
const TASK_STATUS_PROTOCOL_LAST_LINE =
	"Report both honestly and only once the turn's work is finished. Do not ask the user whether to continue: report `partial` and keep working.";

// Agents sometimes wrap the status word in markdown (`` `complete` ``, `**complete**`).
// The backtick is written as an escape so this file stays template-literal safe.
const BACKTICK = "\u0060";
const MARKDOWN_PADDING = `[${BACKTICK}'"*]*`;

const KANBAN_TASK_STATUS_VALUES: readonly KanbanTaskStatus[] = runtimeTaskKanbanStatusSchema.options;

function isKanbanTaskStatus(value: string): value is KanbanTaskStatus {
	return KANBAN_TASK_STATUS_VALUES.includes(value as KanbanTaskStatus);
}

/**
 * Instruction block prepended to a task prompt, independent of the agent runtime.
 *
 * The two marker lines carry placeholders rather than sample values on purpose: an agent that
 * repeats the example instead of answering it must not look like it reported pushed work.
 */
export function renderTaskStatusProtocol(): string {
	return [
		TASK_STATUS_PROTOCOL_HEADING,
		"",
		"Kanban needs to know whether this task is finished and where its work stands in git. As the very last lines of your final message each turn, write one word per marker:",
		"",
		`${GIT_STATUS_MARKER}: <uncommitted|committed|pushed>`,
		`${KANBAN_STATUS_MARKER}: <complete|partial|blocked>`,
		"",
		`Use exactly one ${GIT_STATUS_MARKER} word — is the work committed, and is it pushed?`,
		"- `uncommitted` — the task worktree still holds changes you have not committed.",
		"- `committed` — your work is committed in the task worktree, but not pushed yet.",
		"- `pushed` — your work is committed and pushed to `origin`.",
		"",
		`Use exactly one ${KANBAN_STATUS_MARKER} word — is anything left for you to do?`,
		"- `complete` — the task is done and nothing is left for you to do.",
		"- `partial` — work remains and you know the next step.",
		"- `blocked` — you need information, access, or a decision only the user can provide.",
		"",
		"When you stop to ask the user for a decision — a list of questions, or a single either/or question — report `blocked`, not `partial`. A `partial` turn is one you could carry on with on your own.",
		"",
		"Replace the placeholders above with your own answer; never repeat a placeholder line as your report.",
		`Report ${GIT_STATUS_MARKER} as \`uncommitted\` unless this very turn committed or pushed work — planning or investigating does neither.`,
		TASK_STATUS_PROTOCOL_LAST_LINE,
	].join("\n");
}

export function hasTaskStatusProtocol(prompt: string): boolean {
	return prompt.includes(TASK_STATUS_PROTOCOL_HEADING);
}

/** Agents phrase the answer loosely ("not yet committed", "`committed + pushed`"). */
function normalizeMarkerValue(raw: string): string {
	return raw
		.toLowerCase()
		.replace(/[`*'"_.:,!?]+/gu, " ")
		.replace(/\s+/gu, " ")
		.trim();
}

// A marker token: the marker name, the markdown an agent may wrap it in, and its colon.
const MARKER_TOKEN_PATTERN = new RegExp(
	`${MARKDOWN_PADDING}(${GIT_STATUS_MARKER}|${KANBAN_STATUS_MARKER})\\s*${MARKDOWN_PADDING}\\s*:`,
	"giu",
);
// What may sit in front of a trailer's marker: indentation and a list bullet, nothing else.
const TRAILER_PREFIX_PATTERN = /^\s*(?:[-*+>]\s*)?$/u;
const FENCE_PATTERN = /^\s*(?:```|~~~)/u;

interface StatusMarkerHit {
	/** Line the marker was reported on, so a caller can drop exactly that line. */
	line: number;
	marker: "git" | "kanban";
	/** Normalized value after the colon, cut where the next marker starts. */
	value: string;
}

function readLineHits(line: string, lineIndex: number): StatusMarkerHit[] {
	const matches = [...line.matchAll(MARKER_TOKEN_PATTERN)];
	const first = matches[0];
	// A marker that only appears inside a sentence ("I will report GIT_STATUS: pushed once done")
	// describes the protocol, it does not report anything.
	if (!first || !TRAILER_PREFIX_PATTERN.test(line.slice(0, first.index))) {
		return [];
	}
	return matches.map((match, position) => {
		const next = matches[position + 1];
		const value = line.slice(match.index + match[0].length, next ? next.index : line.length);
		return {
			line: lineIndex,
			marker: match[1]?.toUpperCase() === GIT_STATUS_MARKER ? "git" : "kanban",
			value: normalizeMarkerValue(value),
		};
	});
}

/**
 * Every protocol trailer in an agent message, in document order. This is the one definition of "a
 * report": only a line that *starts* with a marker counts, and markers quoted inside a fenced code
 * block (agents do paraphrase the instructions that way) never do. Parsing and transcript
 * stripping share it so they cannot drift apart.
 */
function scanStatusMarkerHits(text: string | null | undefined): StatusMarkerHit[] {
	if (!text) {
		return [];
	}
	const hits: StatusMarkerHit[] = [];
	let inFence = false;
	for (const [index, line] of text.split("\n").entries()) {
		if (FENCE_PATTERN.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence) {
			continue;
		}
		hits.push(...readLineHits(line, index));
	}
	return hits;
}

/**
 * Extracts the status marker from an agent message. Tolerates case, markdown emphasis and extra
 * spacing; the last marker wins because agents report status after their summary.
 */
export function parseTaskStatusMarker(text: string | null | undefined): KanbanTaskStatus | null {
	let latest: KanbanTaskStatus | null = null;
	for (const hit of scanStatusMarkerHits(text)) {
		if (hit.marker !== "kanban") {
			continue;
		}
		const candidate = hit.value.split(" ")[0] ?? "";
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

/**
 * Extracts the git status marker from an agent message: did the work get committed, and was it
 * pushed? Tolerates case, markdown emphasis, spacing and the loose phrasings agents reach for
 * instead of the protocol word. The last report wins; an answer we cannot read reports null, which
 * hides the badge rather than guessing at the worktree state.
 */
export function parseGitStatusMarker(text: string | null | undefined): RuntimeTaskGitStatus | null {
	let latest: RuntimeTaskGitStatus | null = null;
	for (const hit of scanStatusMarkerHits(text)) {
		if (hit.marker !== "git") {
			continue;
		}
		const status = GIT_STATUS_ALIASES[hit.value];
		if (status) {
			latest = status;
		}
	}
	return latest;
}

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
	const hits = scanStatusMarkerHits(text);
	if (hits.length === 0) {
		return text;
	}
	const markerLines = new Set(hits.map((hit) => hit.line));
	const keptLines = text.split("\n").filter((_line, index) => !markerLines.has(index));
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
