import { describe, expect, it } from "vitest";

import {
	createTaskLandProgressReporter,
	isVitestFileLine,
	stripAnsi,
	type TaskLandProgress,
} from "../../../src/workspace/task-land-progress";

describe("stripAnsi", () => {
	it("removes colour codes that test runners emit", () => {
		expect(stripAnsi("\u001B[32m✓\u001B[39m test/a.test.ts")).toBe("✓ test/a.test.ts");
	});
});

describe("isVitestFileLine", () => {
	it("recognises a finished test file in both states", () => {
		expect(isVitestFileLine("✓ test/runtime/api-validation.test.ts (24 tests) 88ms")).toBe(true);
		expect(isVitestFileLine("× test/runtime/task-land.test.ts (6 tests) 412ms")).toBe(true);
	});

	it("ignores ordinary output", () => {
		expect(isVitestFileLine("Running type checking and fast tests...")).toBe(false);
		expect(isVitestFileLine("Test Files  117 passed (117)")).toBe(false);
	});
});

describe("createTaskLandProgressReporter", () => {
	it("reports the phase, elapsed time and the running test-file count", () => {
		let clock = 1_000;
		const updates: TaskLandProgress[] = [];
		const reporter = createTaskLandProgressReporter(
			(update) => updates.push(update),
			() => clock,
		);

		reporter.emit("commit", "running the repository pre-commit hook");
		clock += 4_000;
		expect(reporter.noteLine("✓ test/a.test.ts (2 tests) 10ms")).toBe(1);
		expect(reporter.noteLine("not a test line")).toBeNull();
		expect(reporter.noteLine("✓ test/b.test.ts (3 tests) 11ms")).toBe(2);
		reporter.emit("push", "pushing to main", "abc1234");

		expect(updates[0]).toEqual({
			phase: "commit",
			label: "running the repository pre-commit hook",
			elapsedMs: 0,
		});
		expect(updates[1]).toMatchObject({ phase: "push", elapsedMs: 4_000, detail: "abc1234", filesDone: 2 });
		expect(reporter.filesDone()).toBe(2);
	});

	it("does nothing when no sink is wired", () => {
		const reporter = createTaskLandProgressReporter();
		expect(() => reporter.emit("done", "pushed")).not.toThrow();
	});
});
