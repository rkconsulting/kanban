import { describe, expect, it } from "vitest";

import {
	formatElapsed,
	resolveTaskLandActivePhase,
	resolveTaskLandPhaseState,
	resolveTestFileProgressPercent,
} from "./task-land-phases";
import {
	readTaskLandOutcome,
	readTaskLandSections,
	resolveTaskLandGitStatus,
	resolveTaskLandState,
} from "./task-land-widget-utils";

const sections = {
	headline: "Land auto-continue opt-out",
	subtitle: "Moves the switch onto the session summary.",
	whatChanged: "Added a per-task switch.",
	nextSteps: "none",
	acceptance: "The badge survives a reload.",
};

describe("readTaskLandSections", () => {
	it("reads the four sections from the tool input", () => {
		expect(readTaskLandSections(JSON.stringify(sections))).toEqual(sections);
	});

	it("returns null for missing or unparsable input", () => {
		expect(readTaskLandSections(null)).toBeNull();
		expect(readTaskLandSections("not json")).toBeNull();
		expect(readTaskLandSections(JSON.stringify({ message: "x" }))).toBeNull();
	});
});

describe("readTaskLandOutcome", () => {
	it("reads the facts, the conflicts and the bounded output tail", () => {
		expect(
			readTaskLandOutcome(
				JSON.stringify({
					outcome: "landed",
					pushed: true,
					committed: true,
					commitId: "abc1234",
					message: "Committed and pushed abc1234 to main.",
					conflictFiles: [],
					outputTail: ["✓ test/a.test.ts (2 tests)"],
				}),
				null,
			),
		).toMatchObject({
			outcome: "landed",
			pushed: true,
			commitId: "abc1234",
			outputTail: ["✓ test/a.test.ts (2 tests)"],
		});
	});

	it("keeps the tool error when there is no parsable output", () => {
		expect(readTaskLandOutcome(null, "hook failed")).toMatchObject({ error: "hook failed" });
	});

	it("returns null while the call is still running", () => {
		expect(readTaskLandOutcome(null, null)).toBeNull();
	});
});

describe("display derivation", () => {
	it("maps the outcome to the widget state", () => {
		expect(resolveTaskLandState(null)).toBe("running");
		expect(resolveTaskLandState(readTaskLandOutcome(JSON.stringify({ outcome: "landed" }), null))).toBe("landed");
		expect(resolveTaskLandState(readTaskLandOutcome(JSON.stringify({ outcome: "nothing-to-do" }), null))).toBe(
			"landed",
		);
		expect(resolveTaskLandState(readTaskLandOutcome(JSON.stringify({ outcome: "failed" }), null))).toBe("failed");
		expect(resolveTaskLandState(readTaskLandOutcome(JSON.stringify({ outcome: "conflicted" }), null))).toBe("failed");
	});

	it("shows two checks only for a pushed land", () => {
		expect(
			resolveTaskLandGitStatus(readTaskLandOutcome(JSON.stringify({ outcome: "landed", pushed: true }), null)),
		).toBe("pushed");
		expect(
			resolveTaskLandGitStatus(readTaskLandOutcome(JSON.stringify({ outcome: "failed", committed: true }), null)),
		).toBe("committed");
		expect(resolveTaskLandGitStatus(readTaskLandOutcome(JSON.stringify({ outcome: "failed" }), null))).toBeNull();
	});

	it("marks phases done, current and pending from the reported phase", () => {
		expect(resolveTaskLandPhaseState(0, "integrate", "running")).toBe("done");
		expect(resolveTaskLandPhaseState(1, "integrate", "running")).toBe("current");
		expect(resolveTaskLandPhaseState(2, "integrate", "running")).toBe("pending");
		expect(resolveTaskLandPhaseState(2, null, "landed")).toBe("done");
	});

	it("starts on the commit step before the land reports anything", () => {
		// Without a report the ladder still has to say something, and committing is what a land does
		// first — but only while it runs.
		expect(resolveTaskLandPhaseState(0, null, "running")).toBe("current");
		expect(resolveTaskLandPhaseState(1, null, "running")).toBe("pending");
		expect(resolveTaskLandPhaseState(0, null, "failed")).toBe("pending");
	});

	it("marks the step a failed land stopped at", () => {
		expect(resolveTaskLandPhaseState(0, "integrate", "failed")).toBe("done");
		expect(resolveTaskLandPhaseState(1, "integrate", "failed")).toBe("failed");
		expect(resolveTaskLandPhaseState(2, "integrate", "failed")).toBe("pending");
	});

	it("reads the active step from live progress, then from the stage it stopped at", () => {
		const conflicted = readTaskLandOutcome(JSON.stringify({ outcome: "conflicted", stage: "integrate" }), null);
		expect(resolveTaskLandActivePhase("push", conflicted?.stage)).toBe("push");
		expect(resolveTaskLandActivePhase(null, conflicted?.stage)).toBe("integrate");
		// `fetch` is part of the integration: it is what finds the branch moved.
		expect(resolveTaskLandActivePhase("fetch", null)).toBeNull();
		expect(resolveTaskLandActivePhase(null, "fetch")).toBe("integrate");
		expect(resolveTaskLandActivePhase(null, null)).toBeNull();
	});

	it("clamps the test-file bar to the known denominator", () => {
		expect(resolveTestFileProgressPercent(0, 125)).toBe(0);
		expect(resolveTestFileProgressPercent(47, 125)).toBe(38);
		expect(resolveTestFileProgressPercent(200, 125)).toBe(100);
		expect(resolveTestFileProgressPercent(null, 125)).toBe(0);
		// No denominator means no bar at all, rather than a bar that invents one.
		expect(resolveTestFileProgressPercent(47, null)).toBeNull();
	});

	it("formats elapsed time as minutes and seconds", () => {
		expect(formatElapsed(0)).toBe("0:00");
		expect(formatElapsed(4_200)).toBe("0:04");
		expect(formatElapsed(83_000)).toBe("1:23");
	});
});
