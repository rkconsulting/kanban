import { describe, expect, it } from "vitest";
import { resolveCarriedSummaryPatch } from "../../../src/cline-sdk/session-summary-carry";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "awaiting_review",
		mode: "act",
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: 1,
		lastOutputAt: 1,
		reviewReason: "hook",
		exitCode: null,
		lastHookAt: 1,
		latestHookActivity: {
			activityText: "Final: landed the fix",
			toolName: null,
			toolInputSummary: null,
			finalMessage: "landed the fix",
			hookEventName: "agent_end",
			notificationType: null,
			source: "cline-sdk",
		},
		reportedGitStatus: "pushed",
		reportedKanbanStatus: "complete",
		autoContinueDisabled: true,
		warningMessage: "The worktree was rebuilt.",
		contextTokens: 21_000,
		contextWindowTokens: 200_000,
		contextBudgetTokens: 136_000,
		outputRate: { value: 48.5, outputTokens: 970, windowMs: 20_000, at: 1 },
		outputRateAverage: { value: 46.2, outputTokens: 5_120, windowMs: 110_800, samples: 12, at: 1 },
		latestTurnCheckpoint: { turn: 3, ref: "refs/kanban/turn-3", commit: "abc1234", createdAt: 1 },
		previousTurnCheckpoint: { turn: 2, ref: "refs/kanban/turn-2", commit: "def5678", createdAt: 1 },
		lastLand: {
			outcome: "landed",
			pushed: true,
			committed: true,
			commitId: "abc1234",
			targetBranch: "main",
			gitStatus: "pushed",
			message: "Committed and pushed abc1234 to main.",
			at: 1,
		},
		...overrides,
	};
}

describe("resolveCarriedSummaryPatch", () => {
	it("carries what the board already knows about the task", () => {
		const patch = resolveCarriedSummaryPatch(createSummary());

		expect(patch.latestHookActivity?.finalMessage).toBe("landed the fix");
		expect(patch.reportedGitStatus).toBe("pushed");
		expect(patch.reportedKanbanStatus).toBe("complete");
		// Restoring a card must not quietly turn a switch the user flipped back on.
		expect(patch.autoContinueDisabled).toBe(true);
		expect(patch.warningMessage).toBe("The worktree was rebuilt.");
		expect(patch.contextTokens).toBe(21_000);
		expect(patch.contextWindowTokens).toBe(200_000);
		// The prompt budget is what the meter divides by; a rebuilt summary must keep it.
		expect(patch.contextBudgetTokens).toBe(136_000);
		expect(patch.outputRate?.value).toBe(48.5);
		// The task average is a task statistic like the spend: rebuilding the summary continues it.
		expect(patch.outputRateAverage).toEqual({
			value: 46.2,
			outputTokens: 5_120,
			windowMs: 110_800,
			samples: 12,
			at: 1,
		});
		expect(patch.latestTurnCheckpoint?.turn).toBe(3);
		expect(patch.previousTurnCheckpoint?.turn).toBe(2);
		// The checks are Kanban's fact, so a rebuilt summary must not lose them.
		expect(patch.lastLand?.gitStatus).toBe("pushed");
	});

	it("never carries the run state of the session being replaced", () => {
		// `state`, `mode`, `reviewReason` and the spend fields describe the session that is being
		// replaced; a rebuilt summary sets its own, and spend travels as `carriedCostUsd`.
		const patch = resolveCarriedSummaryPatch(createSummary());

		expect(patch).not.toHaveProperty("state");
		expect(patch).not.toHaveProperty("mode");
		expect(patch).not.toHaveProperty("reviewReason");
		expect(patch).not.toHaveProperty("usage");
		expect(patch).not.toHaveProperty("carriedCostUsd");
		expect(patch).not.toHaveProperty("autoContinueCostUsd");
	});

	it("has nothing to carry for a task with no previous summary", () => {
		expect(resolveCarriedSummaryPatch(null)).toEqual({});
		expect(resolveCarriedSummaryPatch(undefined)).toEqual({});
	});

	it("carries explicit nulls, so a rebuild cannot resurrect an older claim", () => {
		const patch = resolveCarriedSummaryPatch(
			createSummary({ reportedGitStatus: null, reportedKanbanStatus: null, latestHookActivity: null }),
		);

		expect(patch.reportedGitStatus).toBeNull();
		expect(patch.reportedKanbanStatus).toBeNull();
		expect(patch.latestHookActivity).toBeNull();
	});
});
