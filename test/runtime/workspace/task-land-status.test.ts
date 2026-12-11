import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { RuntimeTaskLandResponse } from "../../../src/core/api-contract";
import { recordTaskLandResult } from "../../../src/workspace/task-land-result-store";
import { probeTaskLandStatus } from "../../../src/workspace/task-land-status";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

const TASK_ID = "task-1";

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() }).trim();
}

function landResponse(overrides: Partial<RuntimeTaskLandResponse> = {}): RuntimeTaskLandResponse {
	return {
		ok: true,
		outcome: "landed",
		taskId: TASK_ID,
		baseRef: "main",
		committed: true,
		pushed: true,
		rebased: true,
		conflictFiles: [],
		stage: null,
		commitId: "abc1234",
		targetBranch: "main",
		gitStatus: "pushed",
		message: "Committed and pushed abc1234 to main.",
		...overrides,
	};
}

describe("probeTaskLandStatus", () => {
	let home: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;
	let repoPath: string;
	let origin: string;
	let worktreePath: string;

	beforeEach(() => {
		home = createTempDir("kanban-home-task-land-status-");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = home.path;
		process.env.USERPROFILE = home.path;
		process.env.GIT_AUTHOR_NAME = "Test";
		process.env.GIT_AUTHOR_EMAIL = "test@test.com";
		process.env.GIT_COMMITTER_NAME = "Test";
		process.env.GIT_COMMITTER_EMAIL = "test@test.com";

		origin = join(home.path, "remotes", "app.git");
		mkdirSync(origin, { recursive: true });
		git(origin, ["init", "--bare", "--initial-branch=main"]);

		repoPath = join(home.path, "projects", "app");
		mkdirSync(repoPath, { recursive: true });
		git(repoPath, ["init", "--initial-branch=main"]);
		writeFileSync(join(repoPath, "app.txt"), "app\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "initial"]);
		git(repoPath, ["remote", "add", "origin", origin]);
		git(repoPath, ["push", "--set-upstream", "origin", "main"]);

		worktreePath = join(home.path, ".cline", "worktrees", TASK_ID, "app");
		git(repoPath, ["worktree", "add", "--detach", worktreePath, "main"]);
	});

	afterEach(() => {
		for (const key of ["GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"]) {
			delete process.env[key];
		}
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
	});

	it("reports that nothing has run yet, and reads an untouched worktree as pushed", async () => {
		const status = await probeTaskLandStatus({ taskId: TASK_ID, worktreePath, baseRef: "main" });

		expect(status).toMatchObject({
			worktreeAvailable: true,
			targetBranch: "main",
			dirty: false,
			pausedIntegration: false,
			conflictFiles: [],
			lastResult: null,
			// The worktree was created from main and holds no commit of its own, so HEAD is
			// already an ancestor of origin/main.
			gitStatus: "pushed",
		});
		expect(status.headCommit).toBe(git(worktreePath, ["rev-parse", "HEAD"]));
		expect(status.message).toContain("No land has run");
	});

	it("reports uncommitted work, then the ahead count of committed work", async () => {
		writeFileSync(join(worktreePath, "feature.txt"), "work\n", "utf8");
		const dirty = await probeTaskLandStatus({ taskId: TASK_ID, worktreePath, baseRef: "main" });
		expect(dirty).toMatchObject({ dirty: true, gitStatus: "uncommitted" });

		git(worktreePath, ["add", "--all"]);
		git(worktreePath, ["commit", "-m", "task work"]);
		const committed = await probeTaskLandStatus({ taskId: TASK_ID, worktreePath, baseRef: "main" });
		expect(committed).toMatchObject({ dirty: false, gitStatus: "committed", aheadOfTarget: 1, behindTarget: 0 });
	});

	it("surfaces the outcome of a land whose caller never saw the response", async () => {
		await recordTaskLandResult(landResponse());

		const status = await probeTaskLandStatus({ taskId: TASK_ID, worktreePath, baseRef: "main" });

		expect(status.lastResult?.result.outcome).toBe("landed");
		expect(status.message).toContain("abc1234 is pushed to main");
	});

	it("reports a missing worktree instead of throwing", async () => {
		const status = await probeTaskLandStatus({
			taskId: TASK_ID,
			worktreePath: join(home.path, "does-not-exist"),
			baseRef: "main",
		});

		expect(status.worktreeAvailable).toBe(false);
		expect(status.headCommit).toBeNull();
		expect(status.message).toContain("not available");
	});

	it("checks a feature landing's branch when one is given", async () => {
		const status = await probeTaskLandStatus({
			taskId: TASK_ID,
			worktreePath,
			baseRef: "main",
			targetBranch: "feature/x",
		});

		expect(status.targetBranch).toBe("feature/x");
		// The branch does not exist yet, so there is no origin ref to compare against.
		expect(status.aheadOfTarget).toBeNull();
	});

	it("names a paused rebase and its conflict files", async () => {
		await recordTaskLandResult(
			landResponse({ ok: false, outcome: "conflicted", conflictFiles: ["app.txt"], stage: "integrate" }),
		);
		// origin moves, the task worktree holds a conflicting edit, and the rebase stops where a
		// land would leave it: paused, for the next land to resume.
		writeFileSync(join(repoPath, "app.txt"), "origin change\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "origin moved"]);
		git(repoPath, ["push", "origin", "main"]);
		writeFileSync(join(worktreePath, "app.txt"), "task change\n", "utf8");
		git(worktreePath, ["add", "--all"]);
		git(worktreePath, ["commit", "-m", "task change"]);
		git(worktreePath, ["fetch", "origin"]);
		expect(() => git(worktreePath, ["rebase", "origin/main"])).toThrow();

		const status = await probeTaskLandStatus({ taskId: TASK_ID, worktreePath, baseRef: "main" });

		expect(status.pausedIntegration).toBe(true);
		expect(status.conflictFiles).toEqual(["app.txt"]);
		expect(status.message).toContain("PAUSED");
		expect(status.lastResult?.result.outcome).toBe("conflicted");
	});
});
