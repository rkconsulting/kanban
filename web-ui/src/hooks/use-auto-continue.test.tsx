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
};

function createBoard(columnId: BoardColumnId = "in_progress"): BoardData {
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
						startInPlanMode: false,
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
	onNudgeSent?: (taskId: string, decision: AutoContinueDecision) => void;
}

function Harness({ board, session, enabled = true, evaluate, sendPrompt, onNudgeSent }: HarnessProps): null {
	useAutoContinue({
		board: board ?? createBoard(),
		sessions: { "task-1": session ?? createSession() },
		enabled,
		evaluate,
		sendPrompt,
		...(onNudgeSent ? { onNudgeSent } : {}),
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

	it("requests a decision for a finished turn and sends the nudge", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);
		const onNudgeSent = vi.fn();

		await renderHarness({ evaluate, sendPrompt, onNudgeSent });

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
		expect(onNudgeSent).toHaveBeenCalledWith("task-1", CONTINUE);
	});

	it("does nothing while the feature is disabled", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderHarness({ enabled: false, evaluate, sendPrompt });

		expect(evaluate).not.toHaveBeenCalled();
		expect(sendPrompt).not.toHaveBeenCalled();
	});

	it("ignores cards that are not in progress", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderHarness({ board: createBoard("review"), evaluate, sendPrompt });

		expect(evaluate).not.toHaveBeenCalled();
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

		await renderHarness({ evaluate, sendPrompt });
		await renderHarness({ evaluate, sendPrompt });

		expect(evaluate).toHaveBeenCalledTimes(1);
	});

	it("evaluates again once the turn advances", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => true);

		await renderHarness({ evaluate, sendPrompt });
		await renderHarness({ session: createSession({ updatedAt: 20 }), evaluate, sendPrompt });

		expect(evaluate).toHaveBeenCalledTimes(2);
	});

	it("does not report a nudge when the session refused the prompt", async () => {
		const evaluate = vi.fn(async () => CONTINUE);
		const sendPrompt = vi.fn(async () => false);
		const onNudgeSent = vi.fn();

		await renderHarness({ evaluate, sendPrompt, onNudgeSent });

		expect(onNudgeSent).not.toHaveBeenCalled();
	});

	it("swallows a failed decision", async () => {
		const evaluate = vi.fn(async () => {
			throw new Error("Insufficient credits");
		});
		const sendPrompt = vi.fn(async () => true);

		await renderHarness({ evaluate, sendPrompt });

		expect(sendPrompt).not.toHaveBeenCalled();
	});
});
