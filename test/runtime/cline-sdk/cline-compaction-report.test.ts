import { describe, expect, it } from "vitest";

import { describeCompactionNote, formatTokenCount } from "../../../src/cline-sdk/cline-compaction-report";
import type { ContextCompactionReport } from "../../../src/cline-sdk/cline-history-compaction";

function report(overrides: Partial<ContextCompactionReport> = {}): ContextCompactionReport {
	return {
		messages: [],
		estimateBefore: 200_000,
		estimateAfter: 40_000,
		estimateScale: 2,
		stagesApplied: 2,
		targetMet: true,
		...overrides,
	};
}

describe("formatTokenCount", () => {
	it("keeps a note short", () => {
		expect(formatTokenCount(909_000)).toBe("909.0k");
		expect(formatTokenCount(900)).toBe("900");
	});

	it("never renders a non-figure as a number", () => {
		expect(formatTokenCount(0)).toBe("0");
		expect(formatTokenCount(Number.NaN)).toBe("0");
	});
});

describe("describeCompactionNote", () => {
	it("names the measured size before and the estimated size after", () => {
		expect(describeCompactionNote("manual", report(), 909_000)).toBe(
			"Compacted the conversation (909.0k → about 40.0k).",
		);
	});

	it("says a provider rejection happened before the retry", () => {
		const note = describeCompactionNote("overflow", report(), 909_000);

		expect(note).toContain("rejected that request for context size");
		expect(note).toContain("retried it");
	});

	it("admits when the target was not reached", () => {
		const note = describeCompactionNote("proactive", report({ targetMet: false }), 909_000);

		expect(note).toContain("still above this task's target");
	});

	it("does not invent a before-size when nothing was measured", () => {
		expect(describeCompactionNote("manual", report(), null)).toContain("about 40.0k tokens now");
	});
});
