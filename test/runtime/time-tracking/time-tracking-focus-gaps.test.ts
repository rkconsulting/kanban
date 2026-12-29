import { describe, expect, it } from "vitest";
import { createFocusGapJudge, FOCUS_GAP_QUESTION_KEY } from "../../../src/time-tracking/time-tracking-focus-gap-judge";
import {
	MAX_INFERRED_GAP_MS,
	MIN_INFERRED_GAP_MS,
	resolveFocusGaps,
	sumInferredGaps,
} from "../../../src/time-tracking/time-tracking-focus-gaps";

const MINUTE = 60_000;

function session(id: string, startedAt: number, endedAt: number) {
	return { id, startedAt, endedAt };
}

describe("inferred between-session gaps", () => {
	it("measures the gap between two consecutive focus sessions", () => {
		const gaps = resolveFocusGaps([session("a", 0, 10 * MINUTE), session("b", 25 * MINUTE, 30 * MINUTE)]);
		expect(gaps).toEqual([{ key: "a>b", fromSessionId: "a", toSessionId: "b", ms: 15 * MINUTE }]);
	});

	it("ignores a glance away and a night away, and keeps both sides of the window", () => {
		expect(resolveFocusGaps([session("a", 0, 10 * MINUTE), session("b", 11 * MINUTE, 12 * MINUTE)])).toEqual([]);
		expect(
			resolveFocusGaps([session("a", 0, 10 * MINUTE), session("b", 10 * MINUTE + MAX_INFERRED_GAP_MS + 1, 0)]),
		).toEqual([]);
		const atMin = resolveFocusGaps([
			session("a", 0, 10 * MINUTE),
			session("b", 10 * MINUTE + MIN_INFERRED_GAP_MS, 20 * MINUTE),
		]);
		expect(atMin).toHaveLength(1);
	});

	it("sorts sessions by start so an unordered list still yields the real gaps", () => {
		const gaps = resolveFocusGaps([session("b", 25 * MINUTE, 30 * MINUTE), session("a", 0, 10 * MINUTE)]);
		expect(gaps.map((gap) => gap.key)).toEqual(["a>b"]);
	});

	it("counts an unjudged gap and lets the judge only take it back", () => {
		const gaps = resolveFocusGaps([session("a", 0, 10 * MINUTE), session("b", 25 * MINUTE, 30 * MINUTE)]);
		expect(sumInferredGaps(gaps, [])).toEqual({ totalMs: 15 * MINUTE, count: 1 });
		expect(sumInferredGaps(gaps, [{ key: "a>b", accepted: true, at: 0 }])).toEqual({
			totalMs: 15 * MINUTE,
			count: 1,
		});
		expect(sumInferredGaps(gaps, [{ key: "a>b", accepted: false, at: 0 }])).toEqual({ totalMs: 0, count: 0 });
	});
});

describe("the gap judge", () => {
	it("reads its noul answer and treats a refusal as no opinion", async () => {
		let noul = 0.9;
		let answerType: "noul" | "refusal" = "noul";
		const judge = createFocusGapJudge({
			model: "jev-latest",
			client: {
				async create() {
					return {
						model: "jev-latest",
						answers: {
							[FOCUS_GAP_QUESTION_KEY]: answerType === "noul" ? { type: "noul", noul } : { type: "refusal" },
						},
						usage: { input_tokens: 1, output_tokens: 1 },
					};
				},
			},
		});
		const request = { taskTitle: "Fix refund", taskPrompt: "refund fails", gapMs: 10 * MINUTE, context: "gap" };
		expect(await judge(request)).toBe(true);
		noul = 0.1;
		expect(await judge(request)).toBe(false);
		answerType = "refusal";
		expect(await judge(request)).toBeNull();
	});
});
