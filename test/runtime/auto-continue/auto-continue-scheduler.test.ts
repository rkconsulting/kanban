import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	createHarness,
	createSummary,
	decide,
	PARTIAL_MESSAGE,
	partialTurn,
	runTurn,
	startAutoContinueSettingsEnv,
	stopAutoContinueSettingsEnv,
	writeAutoContinueSettings,
} from "./auto-continue-scheduler-harness";

beforeEach(() => {
	startAutoContinueSettingsEnv();
});

afterEach(() => {
	stopAutoContinueSettingsEnv();
});

describe("auto-continue scheduler", () => {
	it("nudges a finished turn in a workspace nobody is watching, exactly once", async () => {
		const harness = createHarness();

		await runTurn(harness);

		expect(harness.deliveries).toHaveLength(1);
		expect(harness.deliveries[0]).toEqual({
			taskId: "task-1",
			prompt: expect.stringContaining("Kanban auto-continue"),
		});
		// The decision and its cost land on the summary, which is what every badge reads.
		expect(harness.owner.summary?.autoContinueCount).toBe(1);
		expect(harness.owner.summary?.lastAutoContinueDecision).toMatchObject({
			action: "continue",
			marker: "partial",
			delivery: "sent",
		});
	});

	it("does not judge the same settled turn again when it is re-emitted", async () => {
		const harness = createHarness();

		await runTurn(harness);
		// The recorded decision and the delivery ack both patch the summary, so the same settled
		// turn arrives several more times — with a newer `updatedAt` each time.
		await harness.observe(partialTurn({ updatedAt: 12 }));
		await harness.observe(partialTurn({ updatedAt: 13 }));

		expect(harness.deliveries).toHaveLength(1);
		expect(harness.owner.records).toHaveLength(1);
	});

	it("judges the next turn once the session runs again", async () => {
		const harness = createHarness();

		await runTurn(harness);
		await runTurn(harness, partialTurn({ updatedAt: 30 }));

		expect(harness.deliveries).toHaveLength(2);
	});

	it("leaves an armed queued turn to the user's message", async () => {
		const harness = createHarness();

		await runTurn(harness, partialTurn({ queuedTurnAt: 1_700_000_000_000 }));

		expect(harness.deliveries).toHaveLength(0);
		expect(harness.owner.records).toHaveLength(0);

		// The queued message starts the next turn, and that one is judged on its own merits.
		await runTurn(harness, partialTurn({ updatedAt: 40 }));
		expect(harness.deliveries).toHaveLength(1);
	});

	it("never nudges past a turn guard waiting for the user", async () => {
		const harness = createHarness();

		await runTurn(harness, partialTurn({ pendingGuard: { kind: "spend", limitUsd: 5, spentUsd: 5, at: 1 } }));

		expect(harness.deliveries).toHaveLength(0);
		expect(harness.owner.records).toHaveLength(0);
	});

	it("leaves a turn the user stopped stopped", async () => {
		// Pause settles a running turn to `idle` with this activity stamped on it; a nudge would
		// restart the very turn the user ended.
		const harness = createHarness();

		await runTurn(
			harness,
			partialTurn({
				state: "idle",
				latestHookActivity: {
					activityText: "Turn canceled",
					toolName: null,
					toolInputSummary: null,
					finalMessage: PARTIAL_MESSAGE,
					hookEventName: "turn_canceled",
					notificationType: null,
					source: "cline-sdk",
				},
			}),
		);

		expect(harness.deliveries).toHaveLength(0);
		expect(harness.owner.records).toHaveLength(0);
	});

	it("stops on a plan turn, a spent budget and a marker-less turn", async () => {
		const planTurn = createHarness();
		await runTurn(planTurn, partialTurn({ mode: "plan" }));
		expect(decide(planTurn)?.reason).toBe("plan_mode");

		const spent = createHarness();
		await runTurn(spent, partialTurn({ autoContinueCount: 3 }));
		expect(decide(spent)?.reason).toBe("budget_exhausted");

		const silent = createHarness();
		await runTurn(silent, createSummary({ state: "awaiting_review", updatedAt: 11 }));

		expect(decide(silent)?.reason).toBe("missing_status");
		expect(planTurn.deliveries).toHaveLength(0);
		expect(spent.deliveries).toHaveLength(0);
		expect(silent.deliveries).toHaveLength(0);
	});

	it("adopts a settled turn it never saw running", async () => {
		// A summary hydrated from `sessions.json` (a restore from Done, a runtime restart) still
		// carries the last finished turn; an earlier run already handled it.
		const harness = createHarness();

		await harness.observe(partialTurn());

		expect(harness.deliveries).toHaveLength(0);
		expect(harness.owner.records).toHaveLength(0);
	});

	it("records nothing at all while the feature is off", async () => {
		writeAutoContinueSettings({ enabled: false });
		const harness = createHarness();

		await runTurn(harness);

		expect(harness.deliveries).toHaveLength(0);
		expect(harness.owner.records).toHaveLength(0);
	});

	it("skips a card that is not being worked on, or that the board does not know", async () => {
		const backlog = createHarness();
		backlog.setBoardColumn("backlog");
		await runTurn(backlog);

		const unknown = createHarness();
		unknown.setBoardColumn(null);
		await runTurn(unknown);

		expect(backlog.owner.records).toHaveLength(0);
		expect(unknown.owner.records).toHaveLength(0);
	});

	it("obeys the per-task switch, and applies a re-enable from the next turn", async () => {
		const harness = createHarness();

		await runTurn(harness, partialTurn({ autoContinueDisabled: true }));
		// Re-enabling must not nudge the turn the user just vetoed.
		await harness.observe(partialTurn({ autoContinueDisabled: false, updatedAt: 14 }));
		expect(harness.deliveries).toHaveLength(0);

		await runTurn(harness, partialTurn({ updatedAt: 20 }));
		expect(harness.deliveries).toHaveLength(1);
	});

	it("records a failed delivery instead of claiming the nudge landed", async () => {
		const harness = createHarness();
		harness.setDelivery({ delivered: false, error: null });

		await runTurn(harness);

		expect(harness.owner.summary?.lastAutoContinueDecision).toMatchObject({
			action: "continue",
			delivery: "failed",
			deliveryError: "The nudge could not be delivered to the session.",
		});
	});
});
