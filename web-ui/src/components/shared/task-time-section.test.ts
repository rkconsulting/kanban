import { describe, expect, it } from "vitest";

import type { RuntimeTaskTimeResponse } from "@/runtime/types";
import { buildTaskTimeBreakdown } from "./task-time-section";

function response(overrides: Partial<RuntimeTaskTimeResponse> = {}): RuntimeTaskTimeResponse {
	return {
		taskId: "task-a",
		enabled: true,
		agentTimeMs: 12 * 60_000,
		timeFocussedMs: 42 * 60_000,
		inferredBetweenMs: 0,
		inferredBetweenGaps: 0,
		estimatedPreMs: null,
		estimatedPostMs: null,
		estimatedReason: null,
		manual: [],
		manualMs: 0,
		betweenTurn: null,
		totalMs: 54 * 60_000,
		estimatedMs: 0,
		doneAt: null,
		report: null,
		reportGenerating: false,
		reportError: null,
		reportStale: false,
		...overrides,
	};
}

describe("task time breakdown tooltip", () => {
	it("shows the two measured buckets and the measured total", () => {
		const lines = buildTaskTimeBreakdown(response()).split("\n");
		expect(lines).toEqual(["Focused (viewer open): 42m", "Agent working time: 12m", "Measured total: 54m"]);
	});

	it("labels every estimate with a tilde and keeps it out of the measured total", () => {
		const text = buildTaskTimeBreakdown(
			response({
				inferredBetweenMs: 60 * 60_000,
				estimatedPreMs: 30 * 60_000,
				estimatedPostMs: 30 * 60_000,
				estimatedMs: 120 * 60_000,
			}),
		);
		expect(text).toContain("Between turns (inferred): ~1h");
		expect(text).toContain("Before the task (estimated): ~30m");
		expect(text).toContain("After the task (estimated): ~30m");
		expect(text).toContain("Estimates: ~2h");
		expect(text).toContain("Measured total: 54m");
	});

	it("renders without data", () => {
		expect(buildTaskTimeBreakdown(null)).toContain("Focused (viewer open): 0m");
	});
});
