import { describe, expect, it } from "vitest";

import { isPlanTurnSummary, shouldMoveSessionToReview } from "./session-column-transitions";

const summary = (overrides: Partial<Parameters<typeof shouldMoveSessionToReview>[0]> = {}) => ({
	state: "awaiting_review" as const,
	mode: "act" as const,
	planOnlyTurn: false,
	...overrides,
});

describe("shouldMoveSessionToReview", () => {
	it("moves an ordinary finished turn out of in progress", () => {
		expect(shouldMoveSessionToReview(summary(), "in_progress")).toBe(true);
	});

	it("never moves a card for a plan-only launch turn", () => {
		expect(shouldMoveSessionToReview(summary({ planOnlyTurn: true }), "in_progress")).toBe(false);
	});

	it("never moves a card for a plan-mode session", () => {
		expect(shouldMoveSessionToReview(summary({ mode: "plan" }), "in_progress")).toBe(false);
	});

	it("ignores cards that are not in progress or not awaiting review", () => {
		expect(shouldMoveSessionToReview(summary(), "review")).toBe(false);
		expect(shouldMoveSessionToReview(summary({ state: "running" }), "in_progress")).toBe(false);
	});
});

describe("isPlanTurnSummary", () => {
	it("is true for either plan signal", () => {
		expect(isPlanTurnSummary({ mode: "plan", planOnlyTurn: false })).toBe(true);
		expect(isPlanTurnSummary({ mode: "act", planOnlyTurn: true })).toBe(true);
		expect(isPlanTurnSummary({ mode: "act", planOnlyTurn: false })).toBe(false);
	});
});
