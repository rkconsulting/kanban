import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { landTaskWork } from "../../../src/workspace/task-land";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

const TASK_ID = "task-1";

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() }).trim();
}

describe("landTaskWork", () => {
	let home: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;
	let repoPath: string;
	let origin: string;
	let worktreePath: string;

	beforeEach(() => {
		home = createTempDir("kanban-home-task-land-");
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

	it("commits the worktree work, pushes it, and fast-forwards the checkout", async () => {
		writeFileSync(join(worktreePath, "feature.txt"), "task work\n", "utf8");

		const result = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: add feature",
		});

		expect(result).toMatchObject({ ok: true, outcome: "landed", committed: true, pushed: true, gitStatus: "pushed" });
		expect(result.commitId).toBeTruthy();
		// The commit reached origin...
		expect(git(origin, ["log", "-1", "--format=%s", "main"])).toBe("task: add feature");
		// ...and the user's checkout was fast-forwarded to it, not left behind.
		expect(git(repoPath, ["rev-parse", "HEAD"])).toBe(git(origin, ["rev-parse", "main"]));
	});

	it("pushes clean work and reports nothing-to-do when origin is already current", async () => {
		const result = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "no changes",
		});

		expect(result).toMatchObject({ ok: true, outcome: "nothing-to-do", committed: false, pushed: true });
	});

	it("reports no-worktree instead of throwing when the worktree is gone", async () => {
		const result = await landTaskWork({
			worktreePath: join(home.path, "does-not-exist"),
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "x",
		});

		expect(result.ok).toBe(false);
		expect(result.outcome).toBe("no-worktree");
	});

	it("lands on a feature branch and leaves the base ref and checkout alone", async () => {
		writeFileSync(join(worktreePath, "feature.txt"), "task work\n", "utf8");
		const baseBefore = git(origin, ["rev-parse", "main"]);

		const result = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			targetBranch: "feature/new-thing",
			taskId: TASK_ID,
			message: "task: add feature",
		});

		expect(result).toMatchObject({
			ok: true,
			outcome: "landed",
			committed: true,
			pushed: true,
			gitStatus: "pushed",
			targetBranch: "feature/new-thing",
		});
		// The work is on the new branch...
		expect(git(origin, ["log", "-1", "--format=%s", "feature/new-thing"])).toBe("task: add feature");
		expect(git(origin, ["rev-parse", "feature/new-thing"])).toBe(result.commitId);
		// ...while the base ref and the user's checkout of it were never touched.
		expect(git(origin, ["rev-parse", "main"])).toBe(baseBefore);
		expect(git(repoPath, ["rev-parse", "HEAD"])).toBe(baseBefore);
		expect(git(repoPath, ["rev-parse", "--abbrev-ref", "HEAD"])).toBe("main");
	});

	it("reports a rejected push instead of claiming success", async () => {
		writeFileSync(join(worktreePath, "feature.txt"), "task work\n", "utf8");
		git(repoPath, ["remote", "remove", "origin"]);

		const result = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: add feature",
		});

		expect(result.ok).toBe(false);
		expect(result.pushed).toBe(false);
		expect(result.gitStatus).toBe("committed");
	});
});
