import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { landTaskWork } from "../../../src/workspace/task-land";
import { listInFlightLandTaskIds } from "../../../src/workspace/task-land-inflight";
import { hasPausedIntegration } from "../../../src/workspace/task-land-integration";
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

	it("integrates a base branch that moved before pushing", async () => {
		writeFileSync(join(worktreePath, "feature.txt"), "task work\n", "utf8");
		// Another landing reaches origin first, which is what makes a plain push impossible.
		writeFileSync(join(repoPath, "other.txt"), "other work\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "other task"]);
		git(repoPath, ["push", "origin", "main"]);

		const result = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: add feature",
		});

		expect(result).toMatchObject({ ok: true, outcome: "landed", rebased: true, pushed: true, gitStatus: "pushed" });
		// Both commits are on origin: the task work did not overwrite the newer base.
		const subjects = git(origin, ["log", "--format=%s", "main"]).split("\n");
		expect(subjects).toContain("other task");
		expect(subjects).toContain("task: add feature");
		expect(git(repoPath, ["rev-parse", "HEAD"])).toBe(git(origin, ["rev-parse", "main"]));
	});

	it("leaves a conflicting integration paused, then resumes it once resolved", async () => {
		writeFileSync(join(repoPath, "app.txt"), "checkout change\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "checkout edit"]);
		git(repoPath, ["push", "origin", "main"]);
		writeFileSync(join(worktreePath, "app.txt"), "task change\n", "utf8");

		const conflicted = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: edit app",
		});

		expect(conflicted).toMatchObject({
			ok: false,
			outcome: "conflicted",
			pushed: false,
			// The step is named so a caller can act on it instead of retrying blindly.
			stage: "integrate",
		});
		expect(conflicted.conflictFiles).toContain("app.txt");
		// The file list rides in the message too: an agent that only reads it still sees it.
		expect(conflicted.message).toContain("app.txt");
		// Nothing reached origin while the integration is paused.
		expect(git(origin, ["log", "--format=%s", "-1", "main"])).toBe("checkout edit");

		// The agent's whole recovery is: edit the file here, stage it, land again.
		writeFileSync(join(worktreePath, "app.txt"), "both changes\n", "utf8");
		git(worktreePath, ["add", "app.txt"]);
		const resumed = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: edit app",
		});

		expect(resumed).toMatchObject({ ok: true, outcome: "landed", pushed: true, gitStatus: "pushed" });
		expect(git(origin, ["show", "main:app.txt"])).toBe("both changes");
	});

	it("resolves a conflict that only touches project memory without asking", async () => {
		mkdirSync(join(repoPath, ".kanban"), { recursive: true });
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "- base fact\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "memory seed"]);
		git(repoPath, ["push", "origin", "main"]);
		git(worktreePath, ["pull", "--ff-only", "origin", "main"]).length;

		// Origin gets a memory commit from another checkout; this worktree gets its own.
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "- base fact\n- origin fact\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "[UPD] update project memory"]);
		git(repoPath, ["push", "origin", "main"]);
		writeFileSync(join(worktreePath, ".kanban", "memory.md"), "- base fact\n- task fact\n", "utf8");

		const result = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: add memory",
			deps: {
				mergeMemory: async ({ ours, theirs }) => ({
					content: `${ours.trimEnd()}\n${theirs.trim()}\n`,
					source: "llm" as const,
					compacted: false,
					error: null,
				}),
			},
		});

		expect(result).toMatchObject({ ok: true, outcome: "landed", pushed: true });
		// Both sides' facts survive, so a memory conflict never reaches the agent.
		const landedMemory = git(origin, ["show", "main:.kanban/memory.md"]);
		expect(landedMemory).toContain("task fact");
	});

	it("unwinds a paused integration on abort and keeps the task's own commits", async () => {
		writeFileSync(join(repoPath, "app.txt"), "checkout change\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "checkout edit"]);
		git(repoPath, ["push", "origin", "main"]);
		writeFileSync(join(worktreePath, "app.txt"), "task change\n", "utf8");

		await landTaskWork({ worktreePath, repoPath, baseRef: "main", taskId: TASK_ID, message: "task: edit app" });

		const aborted = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: edit app",
			abort: true,
		});

		expect(aborted.outcome).toBe("aborted");
		// The task's own commit is back, with its own content and no rebase left behind.
		expect(git(worktreePath, ["show", "HEAD:app.txt"])).toBe("task change");
		expect(readFileSync(join(worktreePath, "app.txt"), "utf8")).toBe("task change\n");
		expect(git(worktreePath, ["status", "--porcelain"])).toBe("");
	});

	it("reports a committed task when auto-rebase is off and origin moved", async () => {
		writeFileSync(join(repoPath, "other.txt"), "other work\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "other task"]);
		git(repoPath, ["push", "origin", "main"]);
		writeFileSync(join(worktreePath, "feature.txt"), "task work\n", "utf8");

		const result = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: add feature",
			autoRebase: false,
		});

		expect(result.ok).toBe(false);
		expect(result.pushed).toBe(false);
		// The work *is* committed, so the report says so instead of claiming uncommitted.
		expect(result.gitStatus).toBe("committed");
	});

	it("skips a commit whose change is already upstream after the conflict was resolved that way", async () => {
		writeFileSync(join(repoPath, "app.txt"), "checkout change\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "checkout edit"]);
		git(repoPath, ["push", "origin", "main"]);
		writeFileSync(join(worktreePath, "app.txt"), "task change\n", "utf8");

		const conflicted = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: edit app",
		});
		expect(conflicted.outcome).toBe("conflicted");

		// The documented policy says "take the base branch's version and re-apply yours on top".
		// Taking it verbatim leaves the replayed commit empty, which git refuses to continue.
		writeFileSync(join(worktreePath, "app.txt"), "checkout change\n", "utf8");
		git(worktreePath, ["add", "app.txt"]);

		const resumed = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: edit app",
		});

		expect(resumed).toMatchObject({ ok: true, outcome: "landed", pushed: true });
		// The upstream version won, which is exactly what the resolution said.
		expect(git(origin, ["show", "main:app.txt"])).toBe("checkout change");
	});

	it("keeps a paused rebase instead of aborting the agent's resolution", async () => {
		writeFileSync(join(repoPath, "app.txt"), "checkout change\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "checkout edit"]);
		git(repoPath, ["push", "origin", "main"]);
		writeFileSync(join(worktreePath, "app.txt"), "task change\n", "utf8");

		await landTaskWork({ worktreePath, repoPath, baseRef: "main", taskId: TASK_ID, message: "task: edit app" });
		writeFileSync(join(worktreePath, "app.txt"), "both changes\n", "utf8");
		git(worktreePath, ["add", "app.txt"]);

		// Hold the index so `git rebase --continue` fails after the resolution was staged. The
		// old code answered that with `rebase --abort`, which threw the resolution away.
		const adminDir = git(worktreePath, ["rev-parse", "--absolute-git-dir"]);
		const indexPathLock = join(adminDir, "index.lock");
		writeFileSync(indexPathLock, "", "utf8");
		try {
			const result = await landTaskWork({
				worktreePath,
				repoPath,
				baseRef: "main",
				taskId: TASK_ID,
				message: "task: edit app",
			});

			expect(result).toMatchObject({ ok: false, outcome: "failed", stage: "integrate", pushed: false });
			// The rebase is still paused, so re-running land picks the resolution back up.
			expect(await hasPausedIntegration(worktreePath)).toBe(true);
			expect(readFileSync(join(worktreePath, "app.txt"), "utf8")).toBe("both changes\n");
		} finally {
			rmSync(indexPathLock, { force: true });
		}
	});

	it("joins a land already in flight for the same task instead of queueing on the lock", async () => {
		writeFileSync(join(worktreePath, "feature.txt"), "task work\n", "utf8");

		const options = { worktreePath, repoPath, baseRef: "main", taskId: TASK_ID, message: "task: add feature" };
		const [first, second] = await Promise.all([landTaskWork(options), landTaskWork(options)]);

		// A caller retrying after a shell timeout gets the first land's real result, not a second
		// land that waits minutes on the repository lock.
		expect(first).toMatchObject({ ok: true, outcome: "landed", commitId: expect.any(String) });
		expect(second).toEqual(first);
		expect(listInFlightLandTaskIds()).toEqual([]);
		// Exactly one commit reached origin, so the work was not landed twice.
		const landed = git(origin, ["log", "--format=%s", "main"])
			.split("\n")
			.filter((line) => line === "task: add feature");
		expect(landed).toHaveLength(1);
	});

	it("settles a checkout that only carries Kanban's own memory divergence", async () => {
		// The user's checkout holds an unpushed project-memory commit; then the task lands, so the
		// checkout is behind too. That is Kanban's own bookkeeping on both sides, and leaving it as
		// a standing divergence is what made the branch control look broken. The land runs the
		// autosync ladder itself, with nobody watching this project: memory is pushed or rebased,
		// and the checkout ends level with the branch.
		mkdirSync(join(repoPath, ".kanban"), { recursive: true });
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "# memory\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "[UPD] update project memory"]);
		writeFileSync(join(worktreePath, "feature.txt"), "task work\n", "utf8");

		const result = await landTaskWork({
			worktreePath,
			repoPath,
			baseRef: "main",
			taskId: TASK_ID,
			message: "task: add feature",
		});

		expect(result.ok).toBe(true);
		// No divergence is left behind, and the memory commit is on the branch.
		expect(git(repoPath, ["rev-parse", "HEAD"])).toBe(git(origin, ["rev-parse", "main"]));
		expect(git(origin, ["log", "--format=%s", "main"])).toContain("[UPD] update project memory");
		expect(readFileSync(join(repoPath, ".kanban", "memory.md"), "utf8")).toBe("# memory\n");
	});
});
