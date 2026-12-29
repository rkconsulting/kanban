import { describe, expect, it, vi } from "vitest";
import { readTimeTrackingReportCompletion } from "../../../src/cline-sdk/time-tracking-completion";
import {
	createTimeTrackingReportTool,
	parseTimeTrackingReportToolInput,
	TIME_TRACKING_REPORT_TOOL_NAME,
} from "../../../src/cline-sdk/time-tracking-tool";

const validInput = {
	language: "de",
	task: "Retoure",
	problem: "Grösse falsch",
	changes: [{ label: "Retoure", hours: 1.5, description: "Prüfung ergänzt" }],
	testing: [{ label: "QA", hours: 0.5, description: "Tests ergänzt" }],
	totalHours: 2,
};

describe("time_tracking_report tool", () => {
	it("parses a valid report and snaps the total to a half hour", () => {
		const parsed = parseTimeTrackingReportToolInput(validInput);
		expect(parsed.language).toBe("de");
		expect(parsed.sections.totalHours).toBe(2);
	});

	it("rejects a total that does not match the line hours", () => {
		expect(() => parseTimeTrackingReportToolInput({ ...validInput, totalHours: 5 })).toThrow(/must match/);
	});

	it("requires at least one change and one testing line", () => {
		expect(() => parseTimeTrackingReportToolInput({ ...validInput, changes: [], totalHours: 0.5 })).toThrow(
			/changes/,
		);
		expect(() => parseTimeTrackingReportToolInput({ ...validInput, testing: [], totalHours: 1.5 })).toThrow(
			/testing/,
		);
		expect(() => parseTimeTrackingReportToolInput({ ...validInput, changes: "nope" })).toThrow(/array/);
	});

	it("reads the optional pre-/post-task estimates, clamps them to half-hour steps and joins their reasons", () => {
		const parsed = parseTimeTrackingReportToolInput({
			...validInput,
			preTask: { hours: 0.74, reason: "bug report" },
			postTask: { hours: 99, reason: "deployment" },
		});
		expect(parsed.estimates.preMs).toBe(30 * 60 * 1000);
		expect(parsed.estimates.postMs).toBe(4 * 60 * 60 * 1000);
		expect(parsed.estimates.reason).toBe("bug report · deployment");
	});

	it("leaves both estimates unset when the model omits them", () => {
		const parsed = parseTimeTrackingReportToolInput(validInput);
		expect(parsed.estimates).toEqual({ preMs: null, postMs: null, reason: null });
	});

	it("refuses an estimate without a reason or with negative hours", () => {
		expect(() => parseTimeTrackingReportToolInput({ ...validInput, preTask: { hours: 1, reason: " " } })).toThrow(
			/reason/,
		);
		expect(() => parseTimeTrackingReportToolInput({ ...validInput, postTask: { hours: -1, reason: "x" } })).toThrow(
			/hours/,
		);
	});

	it("requires a task title and a problem statement", () => {
		expect(() => parseTimeTrackingReportToolInput({ ...validInput, task: " " })).toThrow(/task/);
		expect(() => parseTimeTrackingReportToolInput({ ...validInput, problem: "" })).toThrow(/problem/);
	});

	it("writes the report through the callback and completes the run", async () => {
		const onReport = vi.fn();
		const tool = createTimeTrackingReportTool({ onReport });
		expect(tool.name).toBe(TIME_TRACKING_REPORT_TOOL_NAME);
		expect(tool.lifecycle).toEqual({ completesRun: true });
		const result = (await tool.execute?.(validInput, {} as never)) as { ok: boolean; totalHours: number };
		expect(onReport).toHaveBeenCalledOnce();
		expect(result.ok).toBe(true);
		expect(result.totalHours).toBe(2);
	});

	it("propagates a write failure so the hook can hand the turn back", async () => {
		const tool = createTimeTrackingReportTool({
			onReport: () => {
				throw new Error("disk full");
			},
		});
		await expect(tool.execute?.(validInput, {} as never)).rejects.toThrow("disk full");
	});
});

describe("time report completion detection", () => {
	it("recognises the tool's own payload and nothing else", () => {
		expect(readTimeTrackingReportCompletion('{"ok":true,"kind":"time_tracking_report"}')).toBe(true);
		expect(readTimeTrackingReportCompletion('{"ok":true,"kind":"task_land"}')).toBe(false);
		expect(readTimeTrackingReportCompletion("Here is your report")).toBe(false);
		expect(readTimeTrackingReportCompletion(null)).toBe(false);
	});
});
