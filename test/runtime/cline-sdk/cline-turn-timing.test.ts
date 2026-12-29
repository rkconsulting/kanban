import { describe, expect, it } from "vitest";
import { createDefaultSummary } from "../../../src/cline-sdk/cline-session-state";
import {
	armTurnTimingPatch,
	MAX_TURN_CONTRIBUTION_MS,
	settleStaleTurnTimingPatch,
	settleTurnTimingPatch,
} from "../../../src/cline-sdk/cline-turn-timing";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

function summary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return { ...createDefaultSummary("task-a"), ...overrides };
}

describe("agent turn timing", () => {
	it("books the elapsed turn and clears the marker", () => {
		const patch = settleTurnTimingPatch(summary({ agentTimeMs: 1000, turnStartedAt: 10_000 }), 70_000);
		expect(patch.agentTimeMs).toBe(61_000);
		expect(patch.turnStartedAt).toBeNull();
	});

	it("clamps a turn that spans a suspended machine", () => {
		const patch = settleTurnTimingPatch(summary({ turnStartedAt: 0 }), MAX_TURN_CONTRIBUTION_MS * 5);
		expect(patch.agentTimeMs).toBe(MAX_TURN_CONTRIBUTION_MS);
	});

	it("is a no-op when no turn is armed, so a second report cannot double-book", () => {
		const patch = settleTurnTimingPatch(summary({ agentTimeMs: 5000, turnStartedAt: null }), 999_999);
		expect(patch).toEqual({ turnStartedAt: null });
	});

	it("does not re-arm or settle on a later iteration of the same turn", () => {
		// One turn = one clock: a steer or a second model request keeps the running start.
		const current = summary({ agentTimeMs: 0, turnStartedAt: 10_000 });
		const patch = armTurnTimingPatch(current, 40_000);
		expect(patch).toEqual({});
	});

	it("arms the clock at the turn's first model request", () => {
		const patch = armTurnTimingPatch(summary(), 5000);
		expect(patch).toEqual({ turnStartedAt: 5000 });
	});

	it("re-arms after a parked turn was settled", () => {
		const settled = settleTurnTimingPatch(summary({ turnStartedAt: 10_000 }), 40_000);
		const current = summary({ ...settled });
		expect(armTurnTimingPatch(current, 50_000)).toEqual({ turnStartedAt: 50_000 });
	});

	it("settles a stale turn at updatedAt, never at now", () => {
		const current = summary({ turnStartedAt: 1000, updatedAt: 61_000 });
		expect(settleStaleTurnTimingPatch(current)).toEqual({ agentTimeMs: 60_000, turnStartedAt: null });
	});
});
