import { describe, expect, it } from "vitest";

import {
	planReviewAutoAction,
	resolveReviewAutoActionMode,
	reviewAutoActionKey,
} from "../../../src/auto-actions/review-auto-action";
import type { RuntimeTaskLastLand, RuntimeTaskSessionSummary } from "../../../src/core/api-contract";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "awaiting_review",
		mode: "act",
		agentId: "cline",
		workspacePath: "/tmp/repo",
		pid: null,
		startedAt: null,
		updatedAt: 1,
		lastOutputAt: null,
		reviewReason: "hook",
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		...overrides,
	};
}

function createLand(overrides: Partial<RuntimeTaskLastLand> = {}): RuntimeTaskLastLand {
	return {
		outcome: "landed",
		pushed: true,
		committed: true,
		commitId: "abc123",
		targetBranch: "main",
		gitStatus: "pushed",
		message: "Committed and pushed abc123 to main.",
		at: 100,
		...overrides,
	};
}

const ENABLED_COMMIT = { autoReviewEnabled: true, autoReviewMode: "commit" } as const;
const ENABLED_PR = { autoReviewEnabled: true, autoReviewMode: "pr" } as const;

describe("planReviewAutoAction", () => {
	it("does nothing without a card, or when auto-review is off", () => {
		expect(planReviewAutoAction({ card: null, summary: createSummary(), changedFiles: 0, armedMode: null })).toEqual({
			kind: "none",
			reason: "no_card",
		});
		expect(
			planReviewAutoAction({
				card: { autoReviewEnabled: false },
				summary: createSummary(),
				changedFiles: 3,
				armedMode: null,
			}),
		).toEqual({ kind: "none", reason: "disabled" });
	});

	it("waits until the turn has settled", () => {
		expect(
			planReviewAutoAction({
				card: ENABLED_COMMIT,
				summary: createSummary({ state: "running" }),
				changedFiles: 1,
				armedMode: null,
			}),
		).toEqual({ kind: "none", reason: "not_settled" });
	});

	it("moves a landed card on for commit mode, because the work is already pushed", () => {
		expect(
			planReviewAutoAction({
				card: ENABLED_COMMIT,
				summary: createSummary({ lastLand: createLand() }),
				changedFiles: 0,
				armedMode: null,
			}),
		).toEqual({ kind: "move-to-done", reason: "landed" });
	});

	it("still wants the PR for pr mode, and only for a landing that pushed something", () => {
		expect(
			planReviewAutoAction({
				card: ENABLED_PR,
				summary: createSummary({ lastLand: createLand() }),
				changedFiles: 0,
				armedMode: null,
			}),
		).toEqual({ kind: "git-action", action: "pr" });
		// Already asked this landing: do not loop on the same land.
		expect(
			planReviewAutoAction({
				card: ENABLED_PR,
				summary: createSummary({ lastLand: createLand() }),
				changedFiles: 0,
				armedMode: "pr",
			}),
		).toEqual({ kind: "none", reason: "awaiting_action" });
		// A land that pushed nothing new has no PR to open.
		expect(
			planReviewAutoAction({
				card: ENABLED_PR,
				summary: createSummary({
					lastLand: createLand({ outcome: "nothing-to-do", committed: false, commitId: null }),
				}),
				changedFiles: 0,
				armedMode: null,
			}),
		).toEqual({ kind: "none", reason: "landed_nothing_new" });
	});

	it("fires the card's git action when a review arrives with uncommitted work", () => {
		expect(
			planReviewAutoAction({ card: ENABLED_COMMIT, summary: createSummary(), changedFiles: 2, armedMode: null }),
		).toEqual({ kind: "git-action", action: "commit" });
		expect(
			planReviewAutoAction({ card: ENABLED_PR, summary: createSummary(), changedFiles: 2, armedMode: null }),
		).toEqual({ kind: "git-action", action: "pr" });
	});

	it("moves the card on once the action it fired left a clean worktree", () => {
		expect(
			planReviewAutoAction({ card: ENABLED_COMMIT, summary: createSummary(), changedFiles: 0, armedMode: "commit" }),
		).toEqual({ kind: "move-to-done", reason: "clean_after_action" });
	});

	it("leaves an already-clean review alone, so a plan answer is not treated as finished work", () => {
		expect(
			planReviewAutoAction({ card: ENABLED_COMMIT, summary: createSummary(), changedFiles: 0, armedMode: null }),
		).toEqual({ kind: "none", reason: "clean_without_action" });
	});

	it("does nothing it cannot verify", () => {
		expect(
			planReviewAutoAction({ card: ENABLED_COMMIT, summary: createSummary(), changedFiles: null, armedMode: null }),
		).toEqual({ kind: "none", reason: "unprobeable" });
	});
});

describe("reviewAutoActionKey", () => {
	it("changes with the turn or the landing, not with the summary object", () => {
		const base = createSummary({ latestTurnCheckpoint: { turn: 2, ref: "refs/x", commit: "c1", createdAt: 1 } });
		const sameAgain = createSummary({
			latestTurnCheckpoint: { turn: 2, ref: "refs/x", commit: "c2", createdAt: 2 },
			updatedAt: 99,
		});
		expect(reviewAutoActionKey(sameAgain)).toBe(reviewAutoActionKey(base));
		expect(reviewAutoActionKey(createSummary({ lastLand: createLand() }))).not.toBe(reviewAutoActionKey(base));
	});
});

describe("resolveReviewAutoActionMode", () => {
	it("treats anything that is not pr as commit", () => {
		expect(resolveReviewAutoActionMode("pr")).toBe("pr");
		expect(resolveReviewAutoActionMode("commit")).toBe("commit");
		expect(resolveReviewAutoActionMode(undefined)).toBe("commit");
	});
});
