import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
	type AutoContinueDecision,
	type AutoContinueSessionLike,
	type UseAutoContinueOptions,
	useAutoContinue,
} from "@/hooks/use-auto-continue";
import type { BoardColumnId, BoardData } from "@/types";

const CONTINUE: AutoContinueDecision = {
	action: "continue",
	prompt: "Kanban auto-continue 2/3 …",
	attempt: 2,
	costUsd: 0.00002,
	reason: "Jev P(finished)=0.100 < 0.7.",
	decisionAt: 123,
};

function createBoard(columnId: BoardColumnId = "in_progress", startInPlanMode = false): BoardData {
	return {
		columns: [
			{
				id: columnId,
				title: "Working",
				cards: [
					{
						id: "task-1",
						title: "Startup freeze",
						prompt: "Fix the startup freeze.",
						startInPlanMode,
						baseRef: "main",
						createdAt: 0,
						updatedAt: 0,
					},
				],
			},
		],
		dependencies: [],
	};
}

function createSession(overrides: Partial<AutoContinueSessionLike> = {}): AutoContinueSessionLike {
	return {
		state: "idle",
		updatedAt: 10,
		autoContinueCount: 1,
		latestHookActivity: { finalMessage: "Phase 1 done.\n\nKANBAN_STATUS: partial" },
		...overrides,
	};
}

interface HarnessProps {
	board?: BoardData;
	session?: AutoContinueSessionLike;
	enabled?: boolean;
	evaluate: UseAutoContinueOptions["evaluate"];
	sendPrompt: UseAutoContinueOptions["sendPrompt"];
	acknowledgeNudge?: UseAutoContinueOptions["acknowledgeNudge"];
}

function Harness({ board, session, enabled = true, evaluate, sendPrompt, acknowledgeNudge }: HarnessProps): null {
	useAutoContinue({
		board: board ?? createBoard(),
		sessions: { "task-1": session ?? createSession() },
		enabled,
		evaluate,
		sendPrompt,
		...(acknowledgeNudge ? { acknowledgeNudge } : {}),
	});
	return null;
}

describe("useAutoContinue", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.remove();
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
	});

	async function renderHarness(props: HarnessProps): Promise<void> {
		await act(async () => {
			root.render(<Harness {...props} />);
		});
	}

	/**
	 * The real sequence for a turn this app run produced: the task is seen mid-turn first, then
	 * the finished turn arrives. Only that second step is eligible for a nudge — a finished turn
	 * that appears without it came from disk (see the adoption test at the end).
	 */
	async function renderFinishedTurn(props: HarnessProps): Promise<void> {
		const finished = props.session ?? createSession();
		await renderHarness({
			...props,
			session: { ...finished, state: "running", updatedAt: finished.updatedAt - 1 },
		});
		await renderHarness({ ...props, session: finished });
	}

	it("requests a decision for a finished turn and sends the nudge", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);
		const acknowledgeNudge = vi.fn();

		await renderFinishedTurn({ evaluate, sendPrompt, acknowledgeNudge });

		expect(evaluate).toHaveBeenCalledTimes(1);
		expect(evaluate).toHaveBeenCalledWith(
			expect.objectContaining({
				taskId: "task-1",
				taskPrompt: "Fix the startup freeze.",
				finalMessage: "Phase 1 done.\n\nKANBAN_STATUS: partial",
				nudgesUsed: 1,
				planMode: false,
				cancelled: false,
			}),
		);
		expect(sendPrompt).toHaveBeenCalledWith("task-1", CONTINUE.prompt);
		// The decision is recorded before the send, so delivery has to be reported back.
		expect(acknowledgeNudge).toHaveBeenCalledWith("task-1", true, null, 123);
	});

	it("does not evaluate a task whose nudges the user switched off", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderFinishedTurn({ session: createSession({ autoContinueDisabled: true }), evaluate, sendPrompt });

		expect(evaluate).not.toHaveBeenCalled();
		expect(sendPrompt).not.toHaveBeenCalled();
	});

	it("does not nudge the turn that finished while the switch was off, after it is turned back on", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderFinishedTurn({ session: createSession({ autoContinueDisabled: true }), evaluate, sendPrompt });
		// Re-enabling applies from the next turn: the one the user vetoed is already handled.
		await renderHarness({ session: createSession({ autoContinueDisabled: false }), evaluate, sendPrompt });

		expect(evaluate).not.toHaveBeenCalled();
	});

	it("does not nudge the turn a queued composer message resumes", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		// The runtime sends the user's queued message at this boundary, so a nudge would start a
		// second turn on top of it.
		await renderFinishedTurn({
			session: createSession({ queuedTurnAt: 1_700_000_000_000 }),
			evaluate,
			sendPrompt,
		});

		expect(evaluate).not.toHaveBeenCalled();
		expect(sendPrompt).not.toHaveBeenCalled();
	});

	it("does nothing while the feature is disabled", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderHarness({ enabled: false, evaluate, sendPrompt });

		expect(evaluate).not.toHaveBeenCalled();
		expect(sendPrompt).not.toHaveBeenCalled();
	});

	it("ignores cards that are not being worked on", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderHarness({ board: createBoard("backlog"), evaluate, sendPrompt });

		expect(evaluate).not.toHaveBeenCalled();
	});

	it("nudges a finished turn whose card already moved to review", async () => {
		// A native Cline turn ends in `awaiting_review`, which moves the card to review in the
		// same commit. Gating on `in_progress` alone therefore meant a task could only ever be
		// nudged on its very first finished turn — the regression this case pins down.
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderFinishedTurn({ board: createBoard("review"), evaluate, sendPrompt });

		expect(evaluate).toHaveBeenCalledTimes(1);
		expect(sendPrompt).toHaveBeenCalledWith("task-1", CONTINUE.prompt);
	});

	it("suppresses the plan-only launch turn of a plan-first card", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderFinishedTurn({
			board: createBoard("in_progress", true),
			session: createSession({ mode: "act", planOnlyTurn: true }),
			evaluate,
			sendPrompt,
		});

		// Tier 0 makes the actual decision; the hook's job is to report the turn as plan-only.
		expect(evaluate).toHaveBeenCalledWith(expect.objectContaining({ planMode: true }));
	});

	it("nudges a plan-first card once its session is working in act mode", async () => {
		// `startInPlanMode` is a launch preference that outlives the plan turn, so reading it as
		// the session's mode suppressed every later turn of every plan-first card.
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderFinishedTurn({
			board: createBoard("in_progress", true),
			session: createSession({ mode: "act", planOnlyTurn: false }),
			evaluate,
			sendPrompt,
		});

		expect(evaluate).toHaveBeenCalledWith(expect.objectContaining({ planMode: false }));
		expect(sendPrompt).toHaveBeenCalledWith("task-1", CONTINUE.prompt);
	});

	it("does not nudge a session that is still in plan mode", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderFinishedTurn({ session: createSession({ mode: "plan" }), evaluate, sendPrompt });

		expect(evaluate).toHaveBeenCalledWith(expect.objectContaining({ planMode: true }));
	});

	it("waits while the agent is still running", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderHarness({ session: createSession({ state: "running" }), evaluate, sendPrompt });

		expect(evaluate).not.toHaveBeenCalled();
	});

	it("stops after one decision per finished turn", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderFinishedTurn({ evaluate, sendPrompt });
		await renderHarness({ evaluate, sendPrompt });

		expect(evaluate).toHaveBeenCalledTimes(1);
	});

	it("evaluates again once the turn advances", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderFinishedTurn({ evaluate, sendPrompt });
		await renderHarness({ session: createSession({ updatedAt: 20 }), evaluate, sendPrompt });

		expect(evaluate).toHaveBeenCalledTimes(2);
	});

	it("adopts a finished turn that a previous run already handled", async () => {
		// A restart keeps every card, so `sessions.json` hydrates a summary that still carries the
		// last finished turn. Nudging it would restart every partial task on every restart.
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderHarness({ evaluate, sendPrompt });

		expect(evaluate).not.toHaveBeenCalled();
		expect(sendPrompt).not.toHaveBeenCalled();
	});

	it("still nudges a turn that finishes after an adopted one", async () => {
		// Adoption must not silence the task forever: the next turn it produces is judged.
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderHarness({ evaluate, sendPrompt });
		await renderFinishedTurn({
			evaluate,
			sendPrompt,
			session: createSession({ updatedAt: 30 }),
		});

		expect(evaluate).toHaveBeenCalledTimes(1);
		expect(sendPrompt).toHaveBeenCalledWith("task-1", CONTINUE.prompt);
	});

	it("reports a failed delivery when the session refused the prompt", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => false);
		const acknowledgeNudge = vi.fn();

		await renderFinishedTurn({ evaluate, sendPrompt, acknowledgeNudge });

		expect(evaluate).toHaveBeenCalledTimes(1);
		expect(acknowledgeNudge).toHaveBeenCalledWith(
			"task-1",
			false,
			"The nudge could not be delivered to the session.",
			123,
		);
	});

	it("swallows a failed decision", async () => {
		const evaluate = vi.fn(async () => {
			throw new Error("Insufficient credits");
		});
		const sendPrompt = vi.fn(async () => true);

		await renderFinishedTurn({ evaluate, sendPrompt });

		expect(evaluate).toHaveBeenCalledTimes(1);
		expect(sendPrompt).not.toHaveBeenCalled();
	});
});
