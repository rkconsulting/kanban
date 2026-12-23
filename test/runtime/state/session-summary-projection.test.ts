import { describe, expect, it } from "vitest";

import { type RuntimeTaskSessionSummary, runtimeTaskSessionSummarySchema } from "../../../src/core/api-contract";
import {
	projectSessionSummary,
	projectWorkspaceSessions,
	SETTLED_ACTIVITY_PREVIEW_CHARS,
	shouldProjectSessionSummary,
} from "../../../src/state/session-summary-projection";

/** Roughly the shape a long agent turn leaves behind: the same final message twice, ~55 KB. */
const LONG_MESSAGE = "Zeile mit Ergebnis und Begruendung.\n".repeat(1500);

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "7a03c",
		state: "awaiting_review",
		mode: "act",
		agentId: "cline",
		workspacePath: "/Users/rob/dev/projects/casabot-manager",
		pid: 4242,
		startedAt: 1_700_000_000_000,
		updatedAt: 1_700_000_900_000,
		lastOutputAt: 1_700_000_800_000,
		reviewReason: "exit",
		exitCode: 0,
		lastHookAt: 1_700_000_800_000,
		latestHookActivity: {
			activityText: LONG_MESSAGE,
			toolName: null,
			toolInputSummary: null,
			finalMessage: LONG_MESSAGE,
			hookEventName: "assistant_delta",
			notificationType: null,
			source: "cline-sdk",
		},
		warningMessage: "Restored the task worktree at its last saved commit.",
		contextTokens: 91_234,
		contextWindowTokens: 1_000_000,
		contextBudgetTokens: 960_000,
		contextTokensAt: 1_700_000_700_000,
		contextLimitHit: null,
		lastCompaction: { count: 2, at: 1_700_000_600_000, reason: "proactive", savedTokensTotal: 12_000 },
		outputRate: { value: 42, outputTokens: 900, windowMs: 21_000, at: 1_700_000_700_000 },
		outputRateAverage: { value: 38, outputTokens: 2_700, windowMs: 63_000, samples: 3, at: 1_700_000_700_000 },
		usage: { inputTokens: 100, outputTokens: 200, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 3.25 },
		carriedCostUsd: 1.5,
		autoContinueCount: 2,
		autoContinueCostUsd: 0.03,
		autoContinueDisabled: null,
		spendGuardStep: 2,
		pendingGuard: null,
		prongs: [
			{
				id: "p1",
				number: 1,
				parentId: null,
				forkedAtUserTurn: null,
				label: "Main",
				sessionId: "s1",
				createdAt: 1_700_000_000_000,
			},
		],
		activeProngId: "p1",
		queuedTurnAt: null,
		reportedGitStatus: "pushed",
		reportedKanbanStatus: "complete",
		planOnlyTurn: false,
		lastAutoContinueDecision: {
			action: "continue",
			reason: "status_partial",
			source: "heuristic",
			at: 1_700_000_800_000,
			error: null,
		},
		latestTurnCheckpoint: { turn: 4, ref: "refs/kanban/turn-4", commit: "abc123", tree: "tree1", createdAt: 1 },
		previousTurnCheckpoint: { turn: 3, ref: "refs/kanban/turn-3", commit: "def456", tree: "tree2", createdAt: 2 },
		lastLand: {
			outcome: "landed",
			pushed: true,
			committed: true,
			commitId: "abc123",
			targetBranch: "rkc-custom",
			gitStatus: "pushed",
			message: "Landed on rkc-custom.",
			at: 1_700_000_850_000,
		},
		lastAutoReview: {
			verdict: "ok",
			checks: [],
			summary: "No findings.",
			source: "deterministic",
			at: 1_700_000_860_000,
		},
		agentTimeMs: 600_000,
		turnStartedAt: null,
		timeReportFinalizedAt: 1_700_000_870_000,
		...overrides,
	};
}

describe("session summary projection", () => {
	it("keeps every field a settled card renders and bounds only the prose", () => {
		const summary = createSummary();
		const projected = projectSessionSummary(summary);

		// Nothing except the activity prose may change — the rest is what the card, the detail
		// view and the composer render (cost, git chip, review, warning, queued, timings, guard).
		const { latestHookActivity: beforeActivity, ...beforeRest } = summary;
		const { latestHookActivity: afterActivity, ...afterRest } = projected;
		expect(afterRest).toEqual(beforeRest);

		expect(afterActivity?.hookEventName).toBe(beforeActivity?.hookEventName);
		expect(afterActivity?.source).toBe(beforeActivity?.source);
		expect(afterActivity?.toolName).toBe(beforeActivity?.toolName);
		expect(afterActivity?.activityText?.startsWith("Zeile mit Ergebnis")).toBe(true);
		expect(afterActivity?.finalMessage?.startsWith("Zeile mit Ergebnis")).toBe(true);
		expect(afterActivity?.activityText?.length).toBeLessThanOrEqual(SETTLED_ACTIVITY_PREVIEW_CHARS);
		expect(afterActivity?.finalMessage?.length).toBeLessThanOrEqual(SETTLED_ACTIVITY_PREVIEW_CHARS);

		// A projected entry is still a valid summary, so `sessions.json` keeps parsing.
		expect(runtimeTaskSessionSummarySchema.safeParse(projected).success).toBe(true);

		// The point of the exercise: orders of magnitude, not a few percent.
		const beforeBytes = Buffer.byteLength(JSON.stringify(summary), "utf8");
		const afterBytes = Buffer.byteLength(JSON.stringify(projected), "utf8");
		expect(beforeBytes).toBeGreaterThan(80_000);
		expect(afterBytes).toBeLessThan(4_000);
	});

	it("leaves a live turn's record untouched", () => {
		const running = createSummary({ state: "running" });
		expect(shouldProjectSessionSummary(running)).toBe(false);
		expect(projectSessionSummary(running)).toBe(running);

		const idle = createSummary({ state: "idle" });
		expect(projectSessionSummary(idle)).toBe(idle);
	});

	it("leaves an entry with an unanswered guard question untouched", () => {
		const guarded = createSummary({
			pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 4.1, at: 1_700_000_900_000 },
		});
		expect(shouldProjectSessionSummary(guarded)).toBe(false);
		expect(projectSessionSummary(guarded)).toBe(guarded);
	});

	it("is idempotent and keeps the record identity when nothing has to change", () => {
		const projected = projectSessionSummary(createSummary());
		expect(projectSessionSummary(projected)).toBe(projected);

		const sessions = { [projected.taskId]: projected };
		expect(projectWorkspaceSessions(sessions)).toBe(sessions);
	});

	it("projects only the entries that need it in a whole record", () => {
		const live = createSummary({ taskId: "live", state: "running" });
		const settled = createSummary({ taskId: "settled" });
		const sessions = { live, settled };
		const next = projectWorkspaceSessions(sessions);
		expect(next).not.toBe(sessions);
		expect(next.live).toBe(live);
		expect(next.settled).not.toBe(settled);
		expect(next.settled?.latestHookActivity?.finalMessage?.length).toBeLessThanOrEqual(
			SETTLED_ACTIVITY_PREVIEW_CHARS,
		);
	});
});
