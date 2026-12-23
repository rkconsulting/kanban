import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createTaskAutoActions } from "../../../src/auto-actions/task-auto-actions";
import type { ClineTaskSessionService } from "../../../src/cline-sdk/cline-task-session-service";
import type {
	RuntimeBoardCard,
	RuntimeBoardData,
	RuntimeTaskLastLand,
	RuntimeTaskSessionSummary,
} from "../../../src/core/api-contract";
import { resetRuntimeWarningSink, setRuntimeWarningSink } from "../../../src/core/runtime-logger";
import { loadWorkspaceState, saveWorkspaceState } from "../../../src/state/workspace-state";
import type { TerminalSessionManager } from "../../../src/terminal/session-manager";
import { getTaskWorktreePath } from "../../../src/workspace/task-worktree";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

const TASK_ID = "task-1";
const WORKSPACE_ID = "workspace-1";

function git(cwd: string, args: string[]): string {
	const result = spawnSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() });
	if (result.status !== 0) {
		throw new Error(`git ${args.join(" ")} failed: ${result.stderr}`);
	}
	return (result.stdout ?? "").trim();
}

function createCard(overrides: Partial<RuntimeBoardCard> = {}): RuntimeBoardCard {
	return {
		id: TASK_ID,
		title: "Landed task",
		prompt: "Do the thing",
		startInPlanMode: false,
		autoReviewEnabled: true,
		autoReviewMode: "commit",
		baseRef: "main",
		createdAt: 1,
		updatedAt: 1,
		...overrides,
	};
}

function createBoard(card: RuntimeBoardCard | null): RuntimeBoardData {
	return {
		columns: [
			{ id: "backlog", title: "Backlog", cards: [] },
			{ id: "in_progress", title: "In Progress", cards: card ? [card] : [] },
			{ id: "review", title: "Review", cards: [] },
			{ id: "trash", title: "Done", cards: [] },
		],
		dependencies: [],
	};
}

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: TASK_ID,
		state: "awaiting_review",
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: null,
		updatedAt: 2_000,
		lastOutputAt: null,
		reviewReason: "hook",
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		...overrides,
	};
}

function createLand(outcome: "landed" | "nothing-to-do" = "landed"): RuntimeTaskLastLand {
	return {
		outcome,
		pushed: true,
		committed: outcome === "landed",
		commitId: outcome === "landed" ? "abc123" : null,
		targetBranch: "main",
		gitStatus: "pushed",
		message: "Landed.",
		at: 100,
	};
}

describe.sequential("task auto actions", () => {
	let home: { path: string; cleanup: () => void };
	let sandbox: { path: string; cleanup: () => void };
	let projectPath: string;
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;

	beforeEach(() => {
		home = createTempDir("kanban-home-auto-actions-");
		sandbox = createTempDir("kanban-auto-actions-project-");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = home.path;
		process.env.USERPROFILE = home.path;

		projectPath = join(sandbox.path, "app");
		mkdirSync(projectPath, { recursive: true });
		git(projectPath, ["init", "--initial-branch=main"]);
		writeFileSync(join(projectPath, "app.txt"), "app\n", "utf8");
		git(projectPath, ["add", "--all"]);
		git(projectPath, ["commit", "-m", "initial"]);
	});

	afterEach(() => {
		resetRuntimeWarningSink();
		if (previousHome === undefined) {
			delete process.env.HOME;
		} else {
			process.env.HOME = previousHome;
		}
		if (previousUserProfile === undefined) {
			delete process.env.USERPROFILE;
		} else {
			process.env.USERPROFILE = previousUserProfile;
		}
		home.cleanup();
		sandbox.cleanup();
	});

	async function seedBoard(card: RuntimeBoardCard | null): Promise<void> {
		const initial = await loadWorkspaceState(projectPath);
		await saveWorkspaceState(projectPath, {
			board: createBoard(card),
			sessions: {},
			expectedRevision: initial.revision,
		});
	}

	/** A task worktree with one uncommitted file, which is what "the review has work" means. */
	function addDirtyWorktree(): void {
		const worktreePath = getTaskWorktreePath(projectPath, TASK_ID);
		git(projectPath, ["worktree", "add", "--detach", worktreePath, "main"]);
		writeFileSync(join(worktreePath, "feature.txt"), "task work\n", "utf8");
	}

	function createHarness(summary: RuntimeTaskSessionSummary) {
		const sendTaskSessionInput = vi.fn(
			async (..._args: unknown[]): Promise<RuntimeTaskSessionSummary | null> => summary,
		);
		const stopTaskSession = vi.fn(async () => summary);
		const service = {
			getSummary: () => summary,
			sendTaskSessionInput,
			stopTaskSession,
		} as unknown as ClineTaskSessionService;
		const writeInput = vi.fn((..._args: unknown[]): RuntimeTaskSessionSummary | null => summary);
		const terminalManager = {
			writeInput,
			stopTaskSession: () => summary,
		} as unknown as TerminalSessionManager;
		const broadcastWorkspaceStateUpdated = vi.fn();
		const broadcastProjectsUpdated = vi.fn();
		const actions = createTaskAutoActions({
			getClineTaskSessionService: async () => service,
			getTerminalManager: async () => terminalManager,
			getWorkspacePath: () => projectPath,
			loadRuntimeConfig: async () => null,
			broadcastWorkspaceStateUpdated,
			broadcastProjectsUpdated,
		});
		return {
			actions,
			sendTaskSessionInput,
			stopTaskSession,
			writeInput,
			broadcastWorkspaceStateUpdated,
			broadcastProjectsUpdated,
		};
	}

	/** A turn this runtime watched: a hydrated summary alone is adopted, never acted on. */
	function noteReview(harness: ReturnType<typeof createHarness>, summary: RuntimeTaskSessionSummary): void {
		harness.actions.noteSessionSummary(WORKSPACE_ID, createSummary({ taskId: summary.taskId, state: "running" }));
		harness.actions.noteSessionSummary(WORKSPACE_ID, summary);
	}

	async function readBoard(): Promise<RuntimeBoardData> {
		return (await loadWorkspaceState(projectPath)).board;
	}

	it("moves a landed card on without any browser open on the project", async () => {
		await seedBoard(createCard());
		const summary = createSummary({ lastLand: createLand() });
		const harness = createHarness(summary);

		noteReview(harness, summary);
		await harness.actions.flush();

		const board = await readBoard();
		expect(board.columns.find((column) => column.id === "trash")?.cards.map((card) => card.id)).toEqual([TASK_ID]);
		expect(board.columns.find((column) => column.id === "in_progress")?.cards).toEqual([]);
		// The card is Done, so its session is stopped and its worktree dropped.
		expect(harness.stopTaskSession).toHaveBeenCalledWith(TASK_ID);
		// The move is observable: the board frame and the project counts are re-sent.
		expect(harness.broadcastWorkspaceStateUpdated).toHaveBeenCalledWith(WORKSPACE_ID, projectPath);
		expect(harness.broadcastProjectsUpdated).toHaveBeenCalledWith(WORKSPACE_ID);
	});

	it("leaves a card with auto-review off alone", async () => {
		await seedBoard(createCard({ autoReviewEnabled: false }));
		const summary = createSummary({ lastLand: createLand() });
		const harness = createHarness(summary);

		noteReview(harness, summary);
		await harness.actions.flush();

		const board = await readBoard();
		expect(board.columns.find((column) => column.id === "in_progress")?.cards.map((card) => card.id)).toEqual([
			TASK_ID,
		]);
		expect(harness.stopTaskSession).not.toHaveBeenCalled();
	});

	it("fires the card's configured git action when a review arrives with uncommitted work", async () => {
		await seedBoard(createCard({ autoReviewMode: "pr" }));
		addDirtyWorktree();
		const summary = createSummary();
		const harness = createHarness(summary);

		noteReview(harness, summary);
		await harness.actions.flush();

		expect(harness.sendTaskSessionInput).toHaveBeenCalledTimes(1);
		const call = harness.sendTaskSessionInput.mock.calls[0] as unknown as [string, string, string];
		expect(call[2]).toBe("act");
		expect(call[1]).toContain("pull request");

		// A re-emit of the same settled summary cannot fire it a second time.
		noteReview(harness, summary);
		await harness.actions.flush();
		expect(harness.sendTaskSessionInput).toHaveBeenCalledTimes(1);
	});

	it("types the action into a CLI agent's terminal when no Cline session takes it", async () => {
		await seedBoard(createCard());
		addDirtyWorktree();
		const summary = createSummary();
		const harness = createHarness(summary);
		harness.sendTaskSessionInput.mockResolvedValueOnce(null);

		noteReview(harness, summary);
		await harness.actions.flush();

		// The paste, then the Enter that submits it.
		expect(harness.writeInput).toHaveBeenCalledTimes(2);
	});

	it("reports a card it cannot reach instead of failing silently", async () => {
		await seedBoard(createCard());
		addDirtyWorktree();
		const warnings: string[] = [];
		setRuntimeWarningSink((message) => warnings.push(message));
		const summary = createSummary();
		const harness = createHarness(summary);
		harness.sendTaskSessionInput.mockResolvedValueOnce(null);
		harness.writeInput.mockReturnValue(null);

		noteReview(harness, summary);
		await harness.actions.flush();

		expect(warnings.join("\n")).toContain("Auto-review could not send the commit action");
	});

	it("still fires the action after a land that failed, because the work is still there", async () => {
		await seedBoard(createCard());
		addDirtyWorktree();
		const summary = createSummary({
			lastLand: { ...createLand(), outcome: "failed", pushed: false, committed: false, commitId: null },
		});
		const harness = createHarness(summary);

		noteReview(harness, summary);
		await harness.actions.flush();

		expect(harness.sendTaskSessionInput).toHaveBeenCalledTimes(1);
		expect(harness.stopTaskSession).not.toHaveBeenCalled();
	});

	it("adopts a review a previous run left behind instead of acting on it", async () => {
		await seedBoard(createCard());
		const summary = createSummary({ lastLand: createLand() });
		const harness = createHarness(summary);

		// The first summary a run sees for a task is not a turn it watched happen; moving that card
		// would finish work nobody saw land.
		harness.actions.noteSessionSummary(WORKSPACE_ID, summary);
		await harness.actions.flush();

		expect(harness.stopTaskSession).not.toHaveBeenCalled();
		const board = await readBoard();
		expect(board.columns.find((column) => column.id === "in_progress")?.cards.map((card) => card.id)).toEqual([
			TASK_ID,
		]);
	});

	it("ignores a home agent chat and a shell terminal", async () => {
		await seedBoard(createCard());
		const homeSummary = createSummary({ taskId: "__home_agent__", lastLand: createLand() });
		const shellSummary = createSummary({ taskId: "__detail_terminal__:task-1", lastLand: createLand() });
		const harness = createHarness(homeSummary);

		noteReview(harness, homeSummary);
		harness.actions.noteSessionSummary(WORKSPACE_ID, shellSummary);
		await harness.actions.flush();

		expect(harness.sendTaskSessionInput).not.toHaveBeenCalled();
		expect(harness.stopTaskSession).not.toHaveBeenCalled();
	});
});
