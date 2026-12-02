import { describe, expect, it } from "vitest";

import { createClineTurnSettleTracker } from "../../../src/cline-sdk/cline-turn-settle";

describe("createClineTurnSettleTracker", () => {
	it("resolves a wait once the turn reports that it ended", async () => {
		const tracker = createClineTurnSettleTracker();

		const settled = tracker.waitForSettle("task-1", tracker.turnEndCount("task-1"), 1000);
		tracker.settle("task-1");

		await expect(settled).resolves.toBe(true);
	});

	it("resolves a wait as unsettled when the timeout elapses", async () => {
		const tracker = createClineTurnSettleTracker();

		await expect(tracker.waitForSettle("task-1", tracker.turnEndCount("task-1"), 5)).resolves.toBe(false);
	});

	it("resolves a wait immediately when the turn already reported back", async () => {
		const tracker = createClineTurnSettleTracker();
		const countBeforeCancel = tracker.turnEndCount("task-1");
		tracker.settle("task-1");

		// A turn that already ended never reports again, so waiting for the *next* boundary would
		// stall the caller for the whole timeout.
		await expect(tracker.waitForSettle("task-1", countBeforeCancel, 5000)).resolves.toBe(true);
		expect(tracker.turnEndCount("task-1")).toBe(countBeforeCancel + 1);
	});

	it("resolves a wait as unsettled when the task is abandoned", async () => {
		const tracker = createClineTurnSettleTracker();

		const settled = tracker.waitForSettle("task-1", tracker.turnEndCount("task-1"), 1000);
		tracker.abandon("task-1");

		await expect(settled).resolves.toBe(false);
	});

	it("keeps tasks independent of each other", async () => {
		const tracker = createClineTurnSettleTracker();

		const firstTask = tracker.waitForSettle("task-1", tracker.turnEndCount("task-1"), 1000);
		const secondTask = tracker.waitForSettle("task-2", tracker.turnEndCount("task-2"), 5);
		tracker.settle("task-1");

		await expect(firstTask).resolves.toBe(true);
		await expect(secondTask).resolves.toBe(false);
	});
});
