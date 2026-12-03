import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { reconcileBaseBranchDivergence } from "../../src/workspace/base-branch-reconcile";
import { createGitTestEnv } from "../utilities/git-env";
import { createTempDir } from "../utilities/temp-dir";

function git(cwd: string, args: string[]): string {
	const result = spawnSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() });
	if (result.status !== 0) {
		throw new Error([`git ${args.join(" ")} failed in ${cwd}`, result.stdout, result.stderr].join("\n"));
	}
	return result.stdout.trim();
}

interface Fixture {
	/** The user's checkout: a clone sitting on the base branch. */
	checkoutPath: string;
	/** Stands in for a task agent: a separate clone that pushes to origin. */
	taskPath: string;
}

function createFixture(tempRoot: string): Fixture {
	const remotePath = join(tempRoot, "origin.git");
	const seedPath = join(tempRoot, "seed");
	const checkoutPath = join(tempRoot, "checkout");
	const taskPath = join(tempRoot, "task");

	git(tempRoot, ["init", "--bare", "-b", "main", remotePath]);
	git(tempRoot, ["init", "-b", "main", seedPath]);
	writeFileSync(join(seedPath, "README.md"), "line1\nline2\nline3\n");
	git(seedPath, ["add", "."]);
	git(seedPath, ["commit", "-m", "init"]);
	git(seedPath, ["remote", "add", "origin", remotePath]);
	git(seedPath, ["push", "-u", "origin", "main"]);

	git(tempRoot, ["clone", remotePath, checkoutPath]);
	git(tempRoot, ["clone", remotePath, taskPath]);

	return { checkoutPath, taskPath };
}

/** Push work onto origin from the task clone, like an agent publishing a card. */
function pushFromTask(fixture: Fixture, mutate: (taskPath: string) => void): void {
	mutate(fixture.taskPath);
	git(fixture.taskPath, ["add", "-A"]);
	git(fixture.taskPath, ["commit", "-m", "task work"]);
	git(fixture.taskPath, ["push", "origin", "main"]);
}

/** Commit something locally in the user's checkout, which is what makes it diverge. */
function commitLocally(checkoutPath: string, fileName: string, contents: string): void {
	writeFileSync(join(checkoutPath, fileName), contents);
	git(checkoutPath, ["add", "-A"]);
	git(checkoutPath, ["commit", "-m", `local ${fileName}`]);
}

function createDivergedFixture(tempRoot: string): Fixture {
	const fixture = createFixture(tempRoot);
	commitLocally(fixture.checkoutPath, "local.txt", "mine\n");
	pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "new.txt"), "task\n"));
	return fixture;
}

const GIT_ENV_KEYS = [
	"GIT_AUTHOR_NAME",
	"GIT_AUTHOR_EMAIL",
	"GIT_COMMITTER_NAME",
	"GIT_COMMITTER_EMAIL",
	"GIT_CONFIG_GLOBAL",
] as const;

describe("reconcileBaseBranchDivergence", () => {
	let temp: { path: string; cleanup: () => void };
	let previousEnv: Record<string, string | undefined>;

	beforeEach(() => {
		temp = createTempDir("kanban-base-branch-reconcile-");
		previousEnv = Object.fromEntries(GIT_ENV_KEYS.map((key) => [key, process.env[key]]));
		process.env.GIT_AUTHOR_NAME = "Test";
		process.env.GIT_AUTHOR_EMAIL = "test@test.com";
		process.env.GIT_COMMITTER_NAME = "Test";
		process.env.GIT_COMMITTER_EMAIL = "test@test.com";
		process.env.GIT_CONFIG_GLOBAL = "/dev/null";
	});

	afterEach(() => {
		temp.cleanup();
		for (const key of GIT_ENV_KEYS) {
			const previous = previousEnv[key];
			if (previous === undefined) {
				delete process.env[key];
			} else {
				process.env[key] = previous;
			}
		}
	});

	it("rebases local commits onto origin by default", async () => {
		const fixture = createDivergedFixture(temp.path);
		const localHeadBefore = git(fixture.checkoutPath, ["rev-parse", "HEAD"]);

		const result = await reconcileBaseBranchDivergence({ repoPath: fixture.checkoutPath, baseRef: "main" });

		expect(result.outcome).toBe("reconciled-rebase");
		expect(result.ok).toBe(true);
		expect(result.behindCount).toBe(1);
		// The rebase lands on top of origin, so a fast-forward is possible again.
		git(fixture.checkoutPath, ["merge-base", "--is-ancestor", "origin/main", "HEAD"]);
		// The local commit survives with a new sha, and nothing is left behind.
		expect(git(fixture.checkoutPath, ["rev-parse", "HEAD"])).not.toBe(localHeadBefore);
		expect(git(fixture.checkoutPath, ["log", "-1", "--pretty=%s"])).toBe("local local.txt");
		expect(existsSync(join(fixture.checkoutPath, "new.txt"))).toBe(true);
		expect(git(fixture.checkoutPath, ["status", "--porcelain"])).toBe("");
	});

	it("keeps uncommitted edits that do not collide", async () => {
		const fixture = createDivergedFixture(temp.path);
		writeFileSync(join(fixture.checkoutPath, "notes.txt"), "local notes\n");

		const result = await reconcileBaseBranchDivergence({ repoPath: fixture.checkoutPath, baseRef: "main" });

		expect(result.outcome).toBe("reconciled-rebase");
		expect(result.preservedLocalEdits).toBe(true);
		expect(git(fixture.checkoutPath, ["status", "--porcelain"])).toContain("notes.txt");
	});

	it("aborts a conflicting rebase and leaves the checkout untouched", async () => {
		const fixture = createDivergedFixture(temp.path);
		const localHeadBefore = git(fixture.checkoutPath, ["rev-parse", "HEAD"]);
		pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "local.txt"), "theirs\n"));

		const result = await reconcileBaseBranchDivergence({ repoPath: fixture.checkoutPath, baseRef: "main" });

		expect(result.outcome).toBe("reconcile-conflicted");
		expect(result.ok).toBe(false);
		// Nothing moved, and no half-finished rebase is left in the repository.
		expect(git(fixture.checkoutPath, ["rev-parse", "HEAD"])).toBe(localHeadBefore);
		expect(git(fixture.checkoutPath, ["status", "--porcelain"])).toBe("");
		const rebasePath = git(fixture.checkoutPath, ["rev-parse", "--git-path", "rebase-merge"]);
		expect(existsSync(join(fixture.checkoutPath, rebasePath))).toBe(false);
	});

	it("merges only when that strategy is chosen explicitly", async () => {
		const fixture = createDivergedFixture(temp.path);

		const result = await reconcileBaseBranchDivergence({
			repoPath: fixture.checkoutPath,
			baseRef: "main",
			strategy: "merge",
		});

		expect(result.outcome).toBe("reconciled-merge");
		// A merge commit has two parents; a rebase would not have produced one.
		const parents = git(fixture.checkoutPath, ["rev-list", "--parents", "-n", "1", "HEAD"]).split(" ");
		expect(parents).toHaveLength(3);
	});

	it("refuses while another rebase is already in progress", async () => {
		const fixture = createDivergedFixture(temp.path);
		mkdirSync(join(fixture.checkoutPath, ".git", "rebase-merge"));

		const result = await reconcileBaseBranchDivergence({ repoPath: fixture.checkoutPath, baseRef: "main" });

		expect(result.outcome).toBe("reconcile-blocked");
		expect(result.ok).toBe(false);
	});

	it("does nothing when the branch is not diverged", async () => {
		const fixture = createFixture(temp.path);

		const result = await reconcileBaseBranchDivergence({ repoPath: fixture.checkoutPath, baseRef: "main" });

		// Nothing to reconcile: the plain sync owns this case.
		expect(result.outcome).toBe("up-to-date");
	});
});
