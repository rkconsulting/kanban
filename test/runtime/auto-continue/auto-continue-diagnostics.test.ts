import { describe, expect, it } from "vitest";

import { buildAutoContinueDiagnostics } from "../../../src/auto-continue/auto-continue-diagnostics";
import { DEFAULT_AUTO_CONTINUE_SETTINGS } from "../../../src/auto-continue/auto-continue-settings";
import type { RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "awaiting_review",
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
		...overrides,
	};
}

describe("buildAutoContinueDiagnostics", () => {
	it("counts decisions, nudges, stops and judge failures", () => {
		const diagnostics = buildAutoContinueDiagnostics({
			summaries: [
				createSummary({
					taskId: "task-1",
					autoContinueCount: 2,
					autoContinueCostUsd: 0.01,
					lastAutoContinueDecision: {
						action: "continue",
						reason: "judged",
						source: "judge",
						at: 10,
						error: null,
						judgeScore: 0.2,
					},
				}),
				createSummary({
					taskId: "task-2",
					lastAutoContinueDecision: {
						action: "stop",
						reason: "The judge could not be reached",
						source: "judge",
						at: 20,
						error: "403 blocked",
					},
				}),
				createSummary({ taskId: "task-3" }),
			],
			settings: { ...DEFAULT_AUTO_CONTINUE_SETTINGS, enabled: true },
			judgeConfigured: true,
		});

		expect(diagnostics.effective.enabled).toBe(true);
		expect(diagnostics.effective.judgeConfigured).toBe(true);
		expect(diagnostics.totals).toEqual({
			tasks: 3,
			decisions: 2,
			nudges: 2,
			stops: 1,
			judgeFailures: 1,
			costUsd: 0.01,
		});
		expect(diagnostics.lastError).toEqual({
			taskId: "task-2",
			at: 20,
			message: "403 blocked",
		});
	});

	it("keeps the newest decision when both session owners know the task", () => {
		const older = createSummary({
			taskId: "task-1",
			lastAutoContinueDecision: {
				action: "stop",
				reason: "missing_status",
				source: "heuristic",
				at: 5,
				error: null,
			},
		});
		const newer = createSummary({
			taskId: "task-1",
			autoContinueCount: 1,
			lastAutoContinueDecision: {
				action: "continue",
				reason: "judged",
				source: "judge",
				at: 9,
				error: null,
			},
		});

		const diagnostics = buildAutoContinueDiagnostics({
			summaries: [older, newer],
			settings: DEFAULT_AUTO_CONTINUE_SETTINGS,
			judgeConfigured: false,
		});

		expect(diagnostics.totals.tasks).toBe(1);
		expect(diagnostics.totals.decisions).toBe(1);
		expect(diagnostics.totals.nudges).toBe(1);
		expect(diagnostics.lastError).toBeNull();
	});
});
