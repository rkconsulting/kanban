import { describe, expect, it } from "vitest";

import {
	isReportGenerating,
	parseGeneratedReport,
	REPORT_GENERATION_TIMEOUT_MS,
} from "../../../src/time-tracking/time-tracking-report-generation";

const valid = {
	task: "Refund fix",
	problem: "Refunds fail.",
	changes: [{ label: "Refund", hours: 1.4, description: "Added the missing guard" }],
	testing: [{ label: "QA", hours: 0.5, description: "Covered the failing case" }],
};

describe("parsing a generated report", () => {
	it("computes the total from the lines and snaps it to a half hour", () => {
		const parsed = parseGeneratedReport(JSON.stringify(valid));
		expect(parsed.sections.totalHours).toBe(2);
		expect(parsed.sections.changes[0]?.label).toBe("Refund");
		expect(parsed.estimates).toEqual({ preMs: null, postMs: null, reason: null });
	});

	it("reads a fenced reply and the optional estimates", () => {
		const parsed = parseGeneratedReport(
			`Here you go:\n\`\`\`json\n${JSON.stringify({
				...valid,
				preTask: { hours: 0.74, reason: "bug report" },
				postTask: { hours: 99, reason: "deployment" },
			})}\n\`\`\``,
		);
		expect(parsed.estimates.preMs).toBe(30 * 60 * 1000);
		expect(parsed.estimates.postMs).toBe(4 * 60 * 60 * 1000);
		expect(parsed.estimates.reason).toBe("bug report · deployment");
	});

	it("defaults support to an empty list", () => {
		expect(parseGeneratedReport(JSON.stringify(valid)).sections.support).toEqual([]);
	});

	it("refuses a reply that is not JSON or not the right shape", () => {
		expect(() => parseGeneratedReport("no json here")).toThrow(/not JSON/);
		expect(() => parseGeneratedReport(JSON.stringify({ ...valid, changes: [] }))).toThrow(/changes/);
		expect(() =>
			parseGeneratedReport(JSON.stringify({ ...valid, testing: [{ label: "QA", hours: 0.5, description: " " }] })),
		).toThrow(/description/);
	});
});

describe("the generating marker", () => {
	it("reads a recent marker as generating and an old one as abandoned", () => {
		expect(isReportGenerating(null, 1_000)).toBe(false);
		expect(isReportGenerating(1_000, 1_000 + 1_000)).toBe(true);
		expect(isReportGenerating(1_000, 1_000 + REPORT_GENERATION_TIMEOUT_MS)).toBe(false);
	});
});
