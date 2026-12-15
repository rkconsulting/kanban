import { describe, expect, it } from "vitest";

import {
	DEFAULT_AUTO_CONTINUE_NUDGE_BUDGET,
	type DecideAutoContinueInput,
	decideAutoContinue,
	renderAutoContinuePrompt,
} from "../../../src/auto-continue/decide-auto-continue";

function createInput(overrides: Partial<DecideAutoContinueInput> = {}): DecideAutoContinueInput {
	return {
		enabled: true,
		userDisabled: false,
		provenance: "kanban",
		cancelled: false,
		planMode: false,
		sessionState: "idle",
		finalMessage: "Halfway there.\n\nKANBAN_STATUS: partial",
		latestTurnCheckpoint: { turn: 2, ref: "refs/kanban/turn-2", commit: "commit-2", createdAt: 2 },
		previousTurnCheckpoint: { turn: 1, ref: "refs/kanban/turn-1", commit: "commit-1", createdAt: 1 },
		nudgesUsed: 0,
		nudgeBudget: 3,
		...overrides,
	};
}

describe("decideAutoContinue gates", () => {
	it("stops when the feature is disabled, even for a partial turn", () => {
		expect(decideAutoContinue(createInput({ enabled: false }))).toEqual({ action: "stop", reason: "disabled" });
	});

	it("stops when the user switched nudges off for this task", () => {
		expect(decideAutoContinue(createInput({ userDisabled: true }))).toEqual({
			action: "stop",
			reason: "disabled_by_user",
		});
	});

	it("reports the user's switch ahead of the gates it would otherwise hit", () => {
		// The recorded reason is what the UI shows, so the user's own instruction has to win over
		// "plan mode" / "budget exhausted" even when both are also true.
		expect(decideAutoContinue(createInput({ userDisabled: true, planMode: true, nudgesUsed: 9 }))).toEqual({
			action: "stop",
			reason: "disabled_by_user",
		});
	});

	it("stops when the turn was cancelled or superseded", () => {
		expect(decideAutoContinue(createInput({ cancelled: true }))).toEqual({ action: "stop", reason: "cancelled" });
	});

	it("stops for sessions Kanban does not own", () => {
		expect(decideAutoContinue(createInput({ provenance: "external" }))).toEqual({
			action: "stop",
			reason: "external_session",
		});
	});

	it("stops in plan mode", () => {
		expect(decideAutoContinue(createInput({ planMode: true }))).toEqual({ action: "stop", reason: "plan_mode" });
	});

	it("stops while the session is still working", () => {
		expect(decideAutoContinue(createInput({ sessionState: "running" }))).toEqual({
			action: "stop",
			reason: "session_not_idle",
		});
	});

	it("keeps the disabled gate ahead of the other gates", () => {
		expect(decideAutoContinue(createInput({ enabled: false, cancelled: true, planMode: true }))).toEqual({
			action: "stop",
			reason: "disabled",
		});
	});
});

describe("decideAutoContinue status marker", () => {
	it("stops when the agent reported completion", () => {
		expect(decideAutoContinue(createInput({ finalMessage: "Done.\n\nKANBAN_STATUS: complete" }))).toEqual({
			action: "stop",
			reason: "status_complete",
		});
	});

	it("stops when the agent reported being blocked", () => {
		expect(decideAutoContinue(createInput({ finalMessage: "Need the API key.\n\nKANBAN_STATUS: blocked" }))).toEqual({
			action: "stop",
			reason: "status_blocked",
		});
	});

	it("fails closed when the agent ignored the protocol", () => {
		expect(decideAutoContinue(createInput({ finalMessage: null }))).toEqual({
			action: "stop",
			reason: "missing_status",
		});
		expect(decideAutoContinue(createInput({ finalMessage: "Still working on it." }))).toEqual({
			action: "stop",
			reason: "missing_status",
		});
	});
});

describe("decideAutoContinue decision request", () => {
	it("stops a partial turn that closes on a list of questions", () => {
		const finalMessage = [
			"Here is where I got to. Two things need your call:",
			"",
			"1. Should this be `/v1/foo` or `/v1/foos`?",
			"2. Do you want pagination?",
			"",
			"KANBAN_STATUS: partial",
		].join("\n");
		expect(decideAutoContinue(createInput({ finalMessage }))).toEqual({
			action: "stop",
			reason: "awaiting_decision",
		});
	});

	it("stops a partial turn that closes on an either/or question", () => {
		const finalMessage = "Which approach do you prefer?\n\nKANBAN_STATUS: partial";
		expect(decideAutoContinue(createInput({ finalMessage }))).toEqual({
			action: "stop",
			reason: "awaiting_decision",
		});
	});

	it("still continues a partial turn with no decision request", () => {
		const finalMessage = "Wired up half of it; the other half is next.\n\nKANBAN_STATUS: partial";
		expect(decideAutoContinue(createInput({ finalMessage })).action).toBe("continue");
	});

	it("keeps an incidental trailing question from blocking a nudge", () => {
		const finalMessage = "All tests pass. Anything else?\n\nKANBAN_STATUS: partial";
		expect(decideAutoContinue(createInput({ finalMessage })).action).toBe("continue");
	});

	it("keeps the marker gate ahead of the decision-request gate", () => {
		const finalMessage = "Should I do X or Y?\n\nKANBAN_STATUS: complete";
		expect(decideAutoContinue(createInput({ finalMessage }))).toEqual({
			action: "stop",
			reason: "status_complete",
		});
	});
});

describe("decideAutoContinue progress and budget", () => {
	it("stops when the turn produced no new checkpoint", () => {
		const decision = decideAutoContinue(
			createInput({
				latestTurnCheckpoint: { turn: 2, ref: "refs/kanban/turn-2", commit: "commit-1", createdAt: 2 },
			}),
		);
		expect(decision).toEqual({ action: "stop", reason: "stalled" });
	});

	it("stops when two checkpoints share a tree even though their commits differ", () => {
		const decision = decideAutoContinue(
			createInput({
				latestTurnCheckpoint: {
					turn: 2,
					ref: "refs/kanban/turn-2",
					commit: "commit-2",
					tree: "tree-same",
					createdAt: 2,
				},
				previousTurnCheckpoint: {
					turn: 1,
					ref: "refs/kanban/turn-1",
					commit: "commit-1",
					tree: "tree-same",
					createdAt: 1,
				},
			}),
		);
		expect(decision).toEqual({ action: "stop", reason: "stalled" });
	});

	it("continues when checkpoint capture is unavailable", () => {
		const decision = decideAutoContinue(createInput({ latestTurnCheckpoint: null, previousTurnCheckpoint: null }));
		expect(decision.action).toBe("continue");
	});

	it("stops once the nudge budget is spent", () => {
		expect(decideAutoContinue(createInput({ nudgesUsed: 3, nudgeBudget: 3 }))).toEqual({
			action: "stop",
			reason: "budget_exhausted",
		});
	});

	it("falls back to the default budget", () => {
		const decision = decideAutoContinue(
			createInput({ nudgesUsed: DEFAULT_AUTO_CONTINUE_NUDGE_BUDGET, nudgeBudget: undefined }),
		);
		expect(decision).toEqual({ action: "stop", reason: "budget_exhausted" });
	});
});

describe("decideAutoContinue continue path", () => {
	it("continues a partial turn with the next attempt number", () => {
		const decision = decideAutoContinue(createInput({ nudgesUsed: 0, nudgeBudget: 3 }));
		expect(decision).toEqual({
			action: "continue",
			reason: "status_partial",
			attempt: 1,
			prompt: renderAutoContinuePrompt({ attempt: 1, nudgeBudget: 3 }),
		});
	});

	it("keeps counting attempts inside the budget", () => {
		const decision = decideAutoContinue(createInput({ nudgesUsed: 2, nudgeBudget: 3 }));
		expect(decision.action).toBe("continue");
		expect(decision.action === "continue" ? decision.attempt : null).toBe(3);
	});

	it("continues from a turn sitting in review", () => {
		const decision = decideAutoContinue(createInput({ sessionState: "awaiting_review" }));
		expect(decision.action).toBe("continue");
	});
});

describe("renderAutoContinuePrompt", () => {
	it("states the attempt, asks for continuation and restates the protocol", () => {
		const prompt = renderAutoContinuePrompt({ attempt: 2, nudgeBudget: 4 });
		expect(prompt).toContain("Kanban auto-continue 2/4");
		expect(prompt).toContain("Continue from exactly where you stopped.");
		expect(prompt).toContain("KANBAN_STATUS: complete");
	});
});
