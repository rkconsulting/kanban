import { describe, expect, it } from "vitest";

import {
	formatElapsed,
	readTaskLandOutcome,
	readTaskLandSections,
	resolveTaskLandGitStatus,
	resolveTaskLandPhaseState,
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
		expect(resolveTaskLandPhaseState(2, null, "running")).toBe("pending");
		expect(resolveTaskLandPhaseState(2, null, "landed")).toBe("done");
	});

	it("formats elapsed time as minutes and seconds", () => {
		expect(formatElapsed(0)).toBe("0:00");
		expect(formatElapsed(4_200)).toBe("0:04");
		expect(formatElapsed(83_000)).toBe("1:23");
	});
});
