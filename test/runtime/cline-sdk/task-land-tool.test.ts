import { describe, expect, it, vi } from "vitest";

import {
	createTaskLandTool,
	isTaskLandToolFailureNotice,
	parseTaskLandToolInput,
	readTaskLandInputRejection,
} from "../../../src/cline-sdk/task-land-tool";
import type { RuntimeTaskLandResponse } from "../../../src/core/api-contract";
import type { TaskReviewResult } from "../../../src/review/task-review";
import type { LandTaskWorkOptions } from "../../../src/workspace/task-land";
import type { TaskLandReport } from "../../../src/workspace/task-land-report";

const sections = {
	headline: "Land auto-continue opt-out",
	subtitle: "Moves the switch onto the session summary.",
	whatChanged: "Added a per-task switch and carried it across rebuilds.",
	nextSteps: "none",
	acceptance: "The badge survives a reload.",
	message: "[FEAT] per-task auto-continue opt-out",
};

const landed: RuntimeTaskLandResponse = {
	ok: true,
	outcome: "landed",
	taskId: "task-1",
	baseRef: "main",
	targetBranch: "main",
	committed: true,
	pushed: true,
	rebased: false,
	conflictFiles: [],
	stage: null,
	commitId: "abc1234",
	gitStatus: "pushed",
	message: "Committed and pushed abc1234 to main.",
};

describe("parseTaskLandToolInput", () => {
	it("accepts the sections plus a commit message and optional branch", () => {
		expect(parseTaskLandToolInput({ ...sections, branch: " feature/x " })).toMatchObject({
			headline: sections.headline,
			message: sections.message,
			branch: "feature/x",
		});
	});

	it("requires a commit message", () => {
		expect(() => parseTaskLandToolInput({ ...sections, message: "   " })).toThrow(/message/);
	});

	it("still enforces the report sections", () => {
		expect(() => parseTaskLandToolInput({ ...sections, whatChanged: "" })).toThrow(/whatChanged/);
	});

	it("caps the commit message instead of failing the landing", () => {
		expect(parseTaskLandToolInput({ ...sections, message: "x".repeat(3000) }).message).toHaveLength(2000);
	});

	it("reports unusable arguments as a correctable rejection instead of throwing", () => {
		expect(readTaskLandInputRejection({ ...sections, whatChanged: "" })).toMatch(/whatChanged/);
		expect(readTaskLandInputRejection(sections)).toBeNull();
		// A length overrun is not a rejection: the section is clamped, so the call proceeds.
		expect(readTaskLandInputRejection({ ...sections, subtitle: "x".repeat(206) })).toBeNull();
	});

	it("recognises the mistake tracker's report of a failed task_land call", () => {
		expect(isTaskLandToolFailureNotice('1 tool call(s) failed: [task_land] {"ok":false}')).toBe(true);
		expect(isTaskLandToolFailureNotice('1 tool call(s) failed: [run_commands] {"error":"exit 1"}')).toBe(false);
		expect(isTaskLandToolFailureNotice("[task_land] is mentioned in prose")).toBe(false);
		expect(isTaskLandToolFailureNotice(null)).toBe(false);
	});
});

describe("createTaskLandTool", () => {
	it("declares that a successful landing completes the run", () => {
		// The agent loop ends the turn on a successful call and keeps it on an `isError` result —
		// that pairing is the whole reason a landed task does not spend another model turn on a
		// summary it already passed as tool arguments.
		expect(
			createTaskLandTool({ taskId: "task-1", worktreePath: "/tmp/w", repoPath: "/tmp/r", baseRef: "main" })
				.lifecycle,
		).toEqual({
			completesRun: true,
		});
	});

	it("returns the land facts plus the sections and the output tail", async () => {
		let received: LandTaskWorkOptions | null = null;
		let reported: TaskLandReport | null = null;
		const updates: Array<Record<string, unknown>> = [];
		const tool = createTaskLandTool({
			taskId: "task-1",
			worktreePath: "/worktree",
			repoPath: "/repo",
			baseRef: "main",
			land: async (options) => {
				received = options;
				options.onProgress?.({ phase: "commit", label: "running hooks", elapsedMs: 5 });
				options.onLine?.("✓ test/a.test.ts (2 tests) 10ms");
				options.onLine?.("not a test line");
				return landed;
			},
			onResult: (_result, report) => {
				reported = report;
			},
		});

		const output = (await tool.execute(sections, {
			emitUpdate: (update: unknown) => updates.push(update as Record<string, unknown>),
		} as never)) as Record<string, unknown>;

		expect(output).toMatchObject({ ok: true, outcome: "landed", commitId: "abc1234", pushed: true });
		expect(output.report).toMatchObject({ headline: sections.headline, acceptance: sections.acceptance });
		expect(output.outputTail).toEqual(["✓ test/a.test.ts (2 tests) 10ms", "not a test line"]);
		expect(received).toMatchObject({
			taskId: "task-1",
			worktreePath: "/worktree",
			repoPath: "/repo",
			message: sections.message,
		});
		expect(reported).toMatchObject({ whatChanged: sections.whatChanged, nextSteps: "none" });
		expect(updates[0]).toMatchObject({ tool: "task_land", phase: "commit" });
	});

	it("reports the land before the review finishes, so a slow review cannot hide the checks", async () => {
		const order: string[] = [];
		let resolveReview: (review: TaskReviewResult) => void = () => {};
		const reviewPromise = new Promise<TaskReviewResult>((resolve) => {
			resolveReview = resolve;
		});
		const tool = createTaskLandTool({
			taskId: "task-1",
			worktreePath: "/worktree",
			repoPath: "/repo",
			baseRef: "main",
			land: async () => landed,
			onResult: () => order.push("result"),
			onReview: () => order.push("review"),
			review: () => reviewPromise,
		});

		const execution = tool.execute(sections, {} as never);
		// The land is recorded while the review is still running: the card's checks and the turn's
		// settlement must never wait on a probe that can be slow.
		await vi.waitFor(() => {
			expect(order).toEqual(["result"]);
		});
		resolveReview({ verdict: "ok", checks: [], summary: "clean", source: "deterministic", at: 1 });

		const output = (await execution) as Record<string, unknown>;

		expect(order).toEqual(["result", "review"]);
		expect(output.review).toMatchObject({ verdict: "ok" });
	});

	it("targets the requested feature branch", async () => {
		let received: LandTaskWorkOptions | null = null;
		const tool = createTaskLandTool({
			taskId: "task-1",
			worktreePath: "/worktree",
			repoPath: "/repo",
			baseRef: "main",
			land: async (options) => {
				received = options;
				return landed;
			},
		});

		await tool.execute({ ...sections, branch: "feature/x" }, {} as never);

		expect(received).toMatchObject({ targetBranch: "feature/x" });
	});

	it("surfaces a failed land to the model instead of throwing away the detail", async () => {
		const tool = createTaskLandTool({
			taskId: "task-1",
			worktreePath: "/worktree",
			repoPath: "/repo",
			baseRef: "main",
			land: async (options) => {
				options.onLine?.("fatal: pre-commit hook failed");
				return {
					...landed,
					ok: false,
					outcome: "failed",
					pushed: false,
					commitId: null,
					gitStatus: "uncommitted",
					stage: "commit",
					error: "pre-commit hook failed",
				};
			},
		});

		const output = (await tool.execute(sections, {} as never)) as Record<string, unknown>;

		expect(output).toMatchObject({ ok: false, outcome: "failed", stage: "commit", error: "pre-commit hook failed" });
		expect(output.outputTail).toContain("fatal: pre-commit hook failed");
	});

	it("answers unusable arguments with a correctable payload instead of throwing", async () => {
		let landedCalled = false;
		const tool = createTaskLandTool({
			taskId: "task-1",
			worktreePath: "/worktree",
			repoPath: "/repo",
			baseRef: "main",
			land: async () => {
				landedCalled = true;
				return landed;
			},
		});

		// A throw is what produced the SDK's redundant "retrying" notice; a payload marked `ok: false`
		// is re-marked `isError` by the caller's `afterTool`, which keeps the turn for the model.
		const output = (await tool.execute({ ...sections, headline: "<todo>" }, {} as never)) as Record<string, unknown>;

		expect(output).toMatchObject({ ok: false, outcome: "invalid_input" });
		expect(String(output.error)).toMatch(/headline/);
		expect(landedCalled).toBe(false);
	});
});
