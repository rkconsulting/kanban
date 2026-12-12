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

	it("bounds headline and subtitle so the widget cannot be broken by a paragraph", () => {
		expect(() => parseTaskLandReport({ ...valid, headline: "x".repeat(81) })).toThrow(/under 80/);
		expect(() => parseTaskLandReport({ ...valid, subtitle: "x".repeat(201) })).toThrow(/under 200/);
	});

	it("rejects non-object input", () => {
		expect(() => parseTaskLandReport(null)).toThrow(/must be an object/);
		expect(() => parseTaskLandReport([])).toThrow(/must be an object/);
	});
});
