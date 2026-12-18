import { describe, expect, it } from "vitest";

import { parseTaskLandReport } from "../../../src/workspace/task-land-report";

const valid = {
	headline: "Land auto-continue opt-out",
	subtitle: "Moves the switch onto the session summary.",
	whatChanged: "Added setTaskAutoContinueDisabled and carried it across rebuilds.",
	nextSteps: "none",
	acceptance: "Toggling the composer badge survives a reload.",
};

describe("parseTaskLandReport", () => {
	it("accepts the five sections, including nextSteps: none", () => {
		expect(parseTaskLandReport(valid)).toEqual(valid);
	});

	it("trims every section", () => {
		const padded = Object.fromEntries(Object.entries(valid).map(([key, value]) => [key, `  ${value}  `]));
		expect(parseTaskLandReport(padded)).toEqual(valid);
	});

	it("requires each section to be present and non-empty", () => {
		for (const key of Object.keys(valid)) {
			const missing = { ...valid, [key]: "" };
			expect(() => parseTaskLandReport(missing)).toThrow(new RegExp(key));
		}
	});

	it("refuses placeholders, because an advisory warning would be ignored", () => {
		expect(() => parseTaskLandReport({ ...valid, whatChanged: "<fill this in>" })).toThrow(/placeholder/i);
		expect(() => parseTaskLandReport({ ...valid, acceptance: "TODO" })).toThrow(/placeholder/i);
	});

	it("keeps a small overrun exactly as written instead of failing the landing", () => {
		// A model cannot count characters: 206 characters is a normal answer, and refusing it only
		// costs a retry that produces the same line a second time.
		const subtitle = "x".repeat(206);
		expect(parseTaskLandReport({ ...valid, subtitle }).subtitle).toBe(subtitle);
		expect(parseTaskLandReport({ ...valid, headline: "x".repeat(90) }).headline).toHaveLength(90);
	});

	it("clamps a real overrun at a word boundary so the widget cannot be broken by a paragraph", () => {
		const subtitle = `${"word ".repeat(200)}tail`;
		const clamped = parseTaskLandReport({ ...valid, subtitle }).subtitle;
		expect(clamped.length).toBeLessThanOrEqual(201);
		expect(clamped.endsWith("…")).toBe(true);
		expect(clamped.endsWith(" …")).toBe(false);
		expect(clamped.startsWith("word word ")).toBe(true);

		// A long run with no space at all is cut at the limit rather than left unbounded.
		const unbroken = parseTaskLandReport({ ...valid, headline: "x".repeat(400) }).headline;
		expect(unbroken).toHaveLength(81);
		expect(unbroken.endsWith("…")).toBe(true);
	});

	it("rejects non-object input", () => {
		expect(() => parseTaskLandReport(null)).toThrow(/must be an object/);
		expect(() => parseTaskLandReport([])).toThrow(/must be an object/);
	});
});
