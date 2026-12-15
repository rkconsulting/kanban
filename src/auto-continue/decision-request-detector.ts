// Detects a turn that stopped because the agent is waiting on the user for a decision.
//
// "Does this prose ask the user to choose?" is not a question a text heuristic can answer
// reliably, so this module is deliberately conservative: it fires only on the two unambiguous
// shapes — a **list** of questions, or a **single closing question that offers alternatives**
// ("A or B?", "Which approach…?"). Everything else is left to the Jev judge
// (`jev-auto-continue-judge.ts`), which reads the whole message and can weigh context this
// cannot. A signal this weak must never be the only gate, and staying silent must never be read
// as "definitely not a decision".
//
// Both consumers treat a hit the same way — "do not nudge this turn" — so this only ever narrows
// a `continue` into a `stop`, exactly like the judge.

import { stripTaskStatusMarkers } from "./task-status-marker";

export type DecisionRequestKind = "question_list" | "choice_question";

export interface DecisionRequestSignal {
	kind: DecisionRequestKind;
	/** How many question lines the signal was read from (>= 1). */
	questions: number;
}

/** Two or more closing questions read as "the agent is asking the user something". */
const MIN_QUESTION_LINES = 2;

/**
 * Only the closing of a message is considered: a decision request is the last thing the agent
 * asks before it stops. Bounding the window keeps an incidental "?" buried in a long report from
 * counting toward the list threshold.
 */
const CLOSING_WINDOW_LINES = 20;

// The phrasings an agent uses when it wants a pick between options.
const CHOICE_MARKERS: readonly RegExp[] = [
	/\bor\b/iu,
	/\bvs\.?\b/iu,
	/\bversus\b/iu,
	/\beither\b/iu,
	/\bwhich\b/iu,
	/\bprefer\b/iu,
	/\brather\b/iu,
	/\byour call\b/iu,
	/\byour preference\b/iu,
	/\bshould i\b/iu,
	/\bdo you want\b/iu,
	/\bwould you like\b/iu,
	/\blet me know\b/iu,
];

const FENCE_PATTERN = /^\s*(?:```|~~~)/u;
const HEADING_PATTERN = /^\s*#{1,6}\s/u;
const BULLET_PATTERN = /^\s*(?:[-*+]|\d+[.)]|>)\s*/u;
const MARKDOWN_EMPHASIS = /[*_`~]/gu;

function stripMarkup(line: string): string {
	return line.replace(BULLET_PATTERN, "").replace(MARKDOWN_EMPHASIS, "").trim();
}

function isQuestionLine(line: string): boolean {
	return stripMarkup(line).endsWith("?");
}

/**
 * The non-blank prose lines of a message: fenced code blocks, markdown headings and the
 * `GIT_STATUS:` / `KANBAN_STATUS:` trailer are dropped. A question an agent quotes in a fence or
 * writes as a section heading is structure, not a question to the user.
 */
function toContentLines(text: string): string[] {
	const lines: string[] = [];
	let inFence = false;
	for (const line of stripTaskStatusMarkers(text).split("\n")) {
		if (FENCE_PATTERN.test(line)) {
			inFence = !inFence;
			continue;
		}
		if (inFence || HEADING_PATTERN.test(line) || line.trim().length === 0) {
			continue;
		}
		lines.push(line);
	}
	return lines;
}

/**
 * The decision-request signal in a finished turn's final message, or null when nothing
 * unambiguous was found. Null is not proof the agent is unblocked — the judge still decides.
 */
export function detectDecisionRequest(text: string | null | undefined): DecisionRequestSignal | null {
	if (!text) {
		return null;
	}
	const closing = toContentLines(text).slice(-CLOSING_WINDOW_LINES);
	const questionLines = closing.filter(isQuestionLine);
	if (questionLines.length >= MIN_QUESTION_LINES) {
		return { kind: "question_list", questions: questionLines.length };
	}
	// A lone closing question only counts when it plainly offers a choice; an incidental question
	// ("Anything else?") must not read as a blocked task.
	const lastLine = closing.at(-1);
	if (!lastLine || !isQuestionLine(lastLine)) {
		return null;
	}
	const normalized = stripMarkup(lastLine);
	if (CHOICE_MARKERS.some((marker) => marker.test(normalized))) {
		return { kind: "choice_question", questions: 1 };
	}
	return null;
}
