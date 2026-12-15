import { describe, expect, it } from "vitest";

import { detectDecisionRequest } from "../../../src/auto-continue/decision-request-detector";

describe("detectDecisionRequest", () => {
	it("returns null for missing text", () => {
		expect(detectDecisionRequest(null)).toBeNull();
		expect(detectDecisionRequest(undefined)).toBeNull();
		expect(detectDecisionRequest("")).toBeNull();
	});

	it("does not fire on an ordinary partial report", () => {
		const message = "Refactored the parser and updated the call site.\n\nKANBAN_STATUS: partial";
		expect(detectDecisionRequest(message)).toBeNull();
	});

	it("fires on a numbered list of questions", () => {
		const message = [
			"I've reviewed the code. Two things need your input:",
			"",
			"1. Should the endpoint be `/v1/foo` or `/v1/foos`?",
			"2. Do you want pagination on this endpoint?",
			"",
			"KANBAN_STATUS: partial",
		].join("\n");
		expect(detectDecisionRequest(message)).toEqual({ kind: "question_list", questions: 2 });
	});

	it("fires on a bulleted list of questions", () => {
		const message = [
			"Some decisions remain:",
			"- Which database should this use?",
			"- Should the migration be reversible?",
			"",
			"KANBAN_STATUS: partial",
		].join("\n");
		expect(detectDecisionRequest(message)?.kind).toBe("question_list");
	});

	it("fires on a single closing either/or question", () => {
		const message = [
			"I can take two routes: refactor the parser, or patch the call site.",
			"",
			"Would you like me to do the refactor or the quick patch?",
			"",
			"KANBAN_STATUS: partial",
		].join("\n");
		expect(detectDecisionRequest(message)).toEqual({ kind: "choice_question", questions: 1 });
	});

	it("fires on a closing 'which ... prefer' question", () => {
		const message = ["Two options are on the table.", "", "Which do you prefer?", "KANBAN_STATUS: partial"].join(
			"\n",
		);
		expect(detectDecisionRequest(message)?.kind).toBe("choice_question");
	});

	it("does not fire on a lone incidental question", () => {
		const message = "All tests pass and the branch is pushed. Anything else?\n\nKANBAN_STATUS: partial";
		expect(detectDecisionRequest(message)).toBeNull();
	});

	it("does not count a line that only contains a question mark mid-sentence", () => {
		const message = "Was the cache the culprit? It was not.\n\nKANBAN_STATUS: partial";
		expect(detectDecisionRequest(message)).toBeNull();
	});

	it("ignores question-style markdown headings", () => {
		const message = [
			"## Why did the build fail?",
			"A missing dependency.",
			"",
			"## What changed?",
			"Only the lockfile.",
			"",
			"KANBAN_STATUS: partial",
		].join("\n");
		expect(detectDecisionRequest(message)).toBeNull();
	});

	it("ignores a question quoted inside a fenced code block", () => {
		const message = ["As instructed:", "", "```", "Should I use A or B?", "```", "", "Done."].join("\n");
		expect(detectDecisionRequest(message)).toBeNull();
	});

	it("does not treat the protocol trailer as a question", () => {
		const message = "Finished the refactor.\n\nGIT_STATUS: committed\nKANBAN_STATUS: partial";
		expect(detectDecisionRequest(message)).toBeNull();
	});
});
