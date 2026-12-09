import { describe, expect, it } from "vitest";

import {
	buildHandoffPrompt,
	formatHandoffBriefError,
	formatHandoffBriefSkeleton,
	HANDOFF_SECTIONS,
	validateHandoffBrief,
} from "../../src/core/task-handoff-brief";

const VALID_BRIEF = [
	"## Goal",
	"Ship the invoice endpoint in the processor.",
	"",
	"## Decisions already made",
	"POST /invoices; bearer auth is the existing token.",
	"",
	"## Scope here",
	"src/routes/invoices.ts and its test.",
	"",
	"## Out of scope",
	"Manager UI changes - task 123 owns those.",
	"",
	"## Contract",
	"POST /invoices { amount, currency } -> 201 { id }",
	"",
	"## Acceptance",
	"The route test passes and `npx tsc --noEmit` is clean.",
].join("\n");

describe("validateHandoffBrief", () => {
	it("accepts a brief that carries every decision", () => {
		const result = validateHandoffBrief(VALID_BRIEF);

		expect(result).toEqual({ ok: true, missing: [], empty: [] });
	});

	it("names a section that is missing entirely", () => {
		const result = validateHandoffBrief(VALID_BRIEF.replace(/## Contract[\s\S]*?(?=## Acceptance)/u, ""));

		expect(result.ok).toBe(false);
		expect(result.missing).toEqual(["Contract"]);
		expect(result.empty).toEqual([]);
	});

	it("treats a placeholder as an empty section", () => {
		const result = validateHandoffBrief(
			VALID_BRIEF.replace("The route test passes and `npx tsc --noEmit` is clean.", "TBD"),
		);

		expect(result.ok).toBe(false);
		expect(result.missing).toEqual([]);
		expect(result.empty).toEqual(["Acceptance"]);
	});

	it("accepts a section that says nothing is in scope", () => {
		// "None" is a decision; only placeholders are rejected.
		const result = validateHandoffBrief(VALID_BRIEF.replace("Manager UI changes - task 123 owns those.", "None."));

		expect(result.ok).toBe(true);
	});

	it("accepts the sloppier heading spellings an agent actually types", () => {
		const sloppy = [
			"**Goal**",
			"Ship it.",
			"Decisions already made:",
			"POST /invoices.",
			"## In scope",
			"src/routes/invoices.ts",
			"## Not in scope",
			"Manager UI.",
			"## Interface",
			"POST /invoices -> 201",
			"## Done when",
			"the test passes",
		].join("\n");

		expect(validateHandoffBrief(sloppy).ok).toBe(true);
	});

	it("reports every problem at once, not just the first", () => {
		const result = validateHandoffBrief("## Goal\nShip it.\n");

		expect(result.missing).toEqual(
			HANDOFF_SECTIONS.filter((section) => section.key !== "goal").map((section) => section.heading),
		);
	});
});

describe("handoff brief messaging", () => {
	it("hands back a fillable skeleton for every section", () => {
		const skeleton = formatHandoffBriefSkeleton();

		for (const section of HANDOFF_SECTIONS) {
			expect(skeleton).toContain(`## ${section.heading}`);
		}
	});

	it("tells the caller what is missing and how to resend it", () => {
		const validation = validateHandoffBrief("## Goal\nShip it.\n");
		const message = formatHandoffBriefError(validation, "stdin");

		expect(message).toContain("from stdin is incomplete");
		expect(message).toContain("Contract");
		expect(message).toContain("kanban task handoff --project-path <path> --brief-file -");
		expect(message).toContain("## Decisions already made");
	});

	it("distinguishes a missing section from an empty one", () => {
		const message = formatHandoffBriefError(validateHandoffBrief("## Goal\nShip it.\n"), "--brief");

		expect(message).toContain("missing sections:");
		expect(message).not.toContain("empty sections:");
		expect(
			formatHandoffBriefError(validateHandoffBrief(VALID_BRIEF.replace(/## Goal\n[^\n]+/u, "## Goal\n")), "x"),
		).toContain("empty section: Goal");
	});
});

describe("buildHandoffPrompt", () => {
	it("keeps the brief and names the task it came from", () => {
		const prompt = buildHandoffPrompt({
			brief: VALID_BRIEF,
			originTaskId: "task-origin",
			originProjectPath: "/Users/dev/projects/processor",
		});

		expect(prompt).toContain("POST /invoices");
		expect(prompt).toContain("## Origin");
		expect(prompt).toContain("task-origin");
		expect(prompt).toContain("/Users/dev/projects/processor");
	});

	it("forbids re-deriving the decisions and inventing an interface", () => {
		const prompt = buildHandoffPrompt({ brief: VALID_BRIEF, originTaskId: "a", originProjectPath: "/p" });

		expect(prompt).toContain("Do not re-derive them");
		expect(prompt).toContain("Do not invent a different interface");
	});
});
