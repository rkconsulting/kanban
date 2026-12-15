import { describe, expect, it, vi } from "vitest";

import type { AutoContinueJudge } from "../../../src/auto-continue/auto-continue-judge";
import {
	type EvaluateAutoContinueRequest,
	evaluateAutoContinue,
} from "../../../src/auto-continue/auto-continue-service";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

const REQUEST: EvaluateAutoContinueRequest = {
	taskId: "task-1",
	taskTitle: "Startup freeze",
	taskPrompt: "Fix the startup freeze.",
	finalMessage: "All wired up.\n\nKANBAN_STATUS: partial",
	nudgesUsed: 0,
	planMode: false,
	cancelled: false,
};

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "idle",
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: 2,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		latestTurnCheckpoint: { turn: 2, ref: "refs/kanban/turn-2", commit: "commit-2", createdAt: 2 },
		previousTurnCheckpoint: { turn: 1, ref: "refs/kanban/turn-1", commit: "commit-1", createdAt: 1 },
		...overrides,
	};
}

function judgeStub(shouldContinue: boolean, costUsd: number | null = 0.00002, score = 0.25): AutoContinueJudge {
	return { judge: vi.fn(async () => ({ shouldContinue, reason: "judged", costUsd, score })) };
}

describe("evaluateAutoContinue", () => {
	it("stops on the tier-0 gates without calling the judge", async () => {
		const judge = judgeStub(true);
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: createSummary(),
			enabled: false,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge,
		});

		expect(result).toEqual({ action: "stop", reason: "disabled", source: "heuristic", error: null });
		expect(judge.judge).not.toHaveBeenCalled();
	});

	it("stops when the user cancelled before judging", async () => {
		const judge = judgeStub(true);
		const result = await evaluateAutoContinue({
			request: { ...REQUEST, cancelled: true },
			summary: createSummary(),
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge,
		});

		expect(result).toMatchObject({ action: "stop", reason: "cancelled", source: "heuristic" });
		expect(judge.judge).not.toHaveBeenCalled();
	});

	it("stops the nudge when the judge is unconvinced", async () => {
		const judge = judgeStub(false);
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: createSummary(),
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge,
		});

		expect(result).toEqual({
			action: "stop",
			reason: "judged",
			source: "judge",
			costUsd: 0.00002,
			judgeScore: 0.25,
		});
	});

	it("records a judge decision stop under the shared awaiting_decision reason", async () => {
		const judge: AutoContinueJudge = {
			judge: vi.fn(async () => ({
				shouldContinue: false,
				reason: "Jev P(needs decision)=0.920 >= 0.7.",
				awaitingDecision: true,
				costUsd: 0.00003,
			})),
		};
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: createSummary(),
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge,
		});

		expect(result).toEqual({
			action: "stop",
			reason: "awaiting_decision",
			source: "judge",
			costUsd: 0.00003,
			judgeScore: null,
		});
	});

	it("nudges when tier 0 and the judge both agree", async () => {
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: createSummary(),
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge: judgeStub(true, 0.0001),
		});

		expect(result.action).toBe("continue");
		expect(result.source).toBe("judge");
		expect(result.attempt).toBe(1);
		expect(result.prompt).toContain("Kanban auto-continue 1/3");
		expect(result.costUsd).toBe(0.0001);
		expect(result.judgeScore).toBe(0.25);
	});

	it("still nudges on tier 0 alone when no judge is configured", async () => {
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: createSummary(),
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge: null,
		});

		expect(result.action).toBe("continue");
		expect(result.source).toBe("heuristic");
		expect(result.costUsd).toBeNull();
	});

	it("fails closed when the judge throws", async () => {
		const judge: AutoContinueJudge = {
			judge: vi.fn(async () => {
				throw new Error("Insufficient credits");
			}),
		};
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: createSummary(),
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge,
		});

		expect(result.action).toBe("stop");
		expect(result.reason).toContain("judge_failed");
		// The failure survives as a structured error, so the UI can show it instead of a bare "stop".
		expect(result.error).toBe("Insufficient credits");
	});

	it("skips the judge when judge confirmation is disabled", async () => {
		const judge = judgeStub(false);
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: createSummary(),
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: false,
			judge,
		});

		expect(result.action).toBe("continue");
		expect(result.source).toBe("heuristic");
		expect(result.reason).toContain("judge confirmation disabled");
		expect(judge.judge).not.toHaveBeenCalled();
	});

	it("treats a missing session summary as an idle session", async () => {
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: null,
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge: judgeStub(true),
		});

		expect(result.action).toBe("continue");
	});

	it("stops without a judge call while the user has nudges switched off for the task", async () => {
		const judge = judgeStub(true);
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: createSummary({ autoContinueDisabled: true }),
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge,
		});

		expect(result).toEqual({ action: "stop", reason: "disabled_by_user", source: "heuristic", error: null });
		expect(judge.judge).not.toHaveBeenCalled();
	});

	it("does not judge a turn that is still running", async () => {
		const judge = judgeStub(true);
		const result = await evaluateAutoContinue({
			request: REQUEST,
			summary: createSummary({ state: "running" }),
			enabled: true,
			nudgeBudget: 3,
			judgeConfirmationEnabled: true,
			judge,
		});

		expect(result).toMatchObject({ action: "stop", reason: "session_not_idle", source: "heuristic" });
		expect(judge.judge).not.toHaveBeenCalled();
	});
});
