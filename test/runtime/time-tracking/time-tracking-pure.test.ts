import { describe, expect, it } from "vitest";

import type { RuntimeTaskTimeRecord } from "../../../src/core/api-contract";
import { formatReportHours, renderTimeTrackingReportMarkdown } from "../../../src/time-tracking/time-tracking-report";
import { resolveBetweenTurnReading } from "../../../src/time-tracking/time-tracking-spans";
import { resolveTaskTimeTotals, sumManualTimeMs } from "../../../src/time-tracking/time-tracking-totals";

function record(overrides: Partial<RuntimeTaskTimeRecord> = {}): RuntimeTaskTimeRecord {
	return {
		taskId: "task-a",
		agentTimeMs: 0,
		timeFocussedMs: 0,
		focusSessions: [],
		focusGapVerdicts: [],
		estimatedPreMs: null,
		estimatedPostMs: null,
		estimatedReason: null,
		doneAt: null,
		manual: [],
		reports: [],
		published: [],
		reportGeneratingSince: null,
		reportError: null,
		updatedAt: 0,
		...overrides,
	};
}

describe("task time totals", () => {
	it("sums the measured buckets and leaves the estimates out of the total", () => {
		const totals = resolveTaskTimeTotals({
			taskId: "task-a",
			enabled: true,
			agentTimeMs: 1000,
			record: record({
				timeFocussedMs: 2000,
				estimatedPreMs: 30_000,
				estimatedPostMs: 60_000,
				manual: [{ id: "m", kind: "testing", label: null, ms: 4000, at: 0 }],
			}),
			betweenTurn: { totalMs: 99_000, meanMs: 33_000, samples: 3 },
			report: null,
		});
		expect(totals.totalMs).toBe(7000);
		expect(totals.manualMs).toBe(4000);
		expect(totals.betweenTurn?.meanMs).toBe(33_000);
		// The pre-/post-task estimates are reported apart, never added to the measured total.
		expect(totals.estimatedMs).toBe(90_000);
	});

	it("flags a report stale once the measured total moved past its snapshot", () => {
		const report = {
			id: "r1",
			generatedAt: 1,
			language: "en" as const,
			source: "agent" as const,
			markdown: "Task: x",
			totalHours: 1,
			trackedMs: 7000,
			editedAt: null,
		};
		const base = {
			taskId: "task-a",
			enabled: true,
			record: record({
				timeFocussedMs: 2000,
				manual: [{ id: "m", kind: "testing" as const, label: null, ms: 4000, at: 0 }],
			}),
			betweenTurn: null,
			report,
		};
		const fresh = resolveTaskTimeTotals({ ...base, agentTimeMs: 1000 });
		expect(fresh.reportStale).toBe(false);
		const moved = resolveTaskTimeTotals({ ...base, agentTimeMs: 2000 });
		expect(moved.reportStale).toBe(true);
	});

	it("treats a missing agent figure as zero and ignores negative manual time", () => {
		const totals = resolveTaskTimeTotals({
			taskId: "task-a",
			enabled: false,
			agentTimeMs: null,
			record: record({ manual: [{ id: "m", kind: "other", label: "x", ms: -500, at: 0 }] }),
			betweenTurn: null,
			report: null,
		});
		expect(totals.agentTimeMs).toBe(0);
		expect(sumManualTimeMs(totals.manual)).toBe(0);
		expect(totals.enabled).toBe(false);
	});
});

describe("between-turn reading", () => {
	it("pairs a finished agent turn with the next user message", () => {
		const reading = resolveBetweenTurnReading([
			{ role: "user", createdAt: 0 },
			{ role: "assistant", createdAt: 60_000 },
			{ role: "user", createdAt: 120_000 },
			{ role: "assistant", createdAt: 180_000 },
			{ role: "user", createdAt: 300_000 },
		]);
		expect(reading).toEqual({ totalMs: 180_000, meanMs: 90_000, samples: 2 });
	});

	it("drops a gap that means the user walked away", () => {
		const reading = resolveBetweenTurnReading([
			{ role: "assistant", createdAt: 0 },
			{ role: "user", createdAt: 5 * 60 * 60 * 1000 },
		]);
		expect(reading).toBeNull();
	});

	it("has nothing to measure for a kickoff message", () => {
		expect(resolveBetweenTurnReading([{ role: "user", createdAt: 0 }])).toBeNull();
	});
});

describe("report rendering", () => {
	const sections = {
		task: "Retoure prüfen",
		problem: "Die Größe passt nicht.",
		changes: [{ label: "Retoure", hours: 1.5, description: "Prüfung ergänzt" }],
		testing: [{ label: "QA", hours: 0.5, description: "Testfälle ergänzt" }],
		support: [],
		totalHours: 2,
	};

	it("renders the German invoice shape with a comma decimal and Swiss spelling", () => {
		const markdown = renderTimeTrackingReportMarkdown({ ...sections, problem: "Die Grösse passt nicht." }, "de");
		expect(markdown.split("\n")).toEqual([
			"Aufgabe: Retoure prüfen",
			"Problem: Die Grösse passt nicht.",
			"Anpassung Retoure (1,5 h): Prüfung ergänzt",
			"Div. Testing / QA (0,5 h): Testfälle ergänzt",
		]);
	});

	it("renders the English shape and omits empty support lines", () => {
		const markdown = renderTimeTrackingReportMarkdown(sections, "en");
		expect(markdown).toContain("Task: Retoure prüfen");
		expect(markdown).toContain("Change Retoure (1.5 h): Prüfung ergänzt");
		expect(markdown).not.toContain("Team support");
	});

	it("formats one decimal in each language", () => {
		expect(formatReportHours(1.25, "de")).toBe("1,3");
		expect(formatReportHours(1.25, "en")).toBe("1.3");
	});
});
