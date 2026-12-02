import { spawnSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { syncBaseBranchCheckout } from "../../src/workspace/base-branch-sync";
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

/** Commit something in the task clone and push it, like a task agent would. */
function pushFromTask(fixture: Fixture, mutate: (taskPath: string) => void): void {
	mutate(fixture.taskPath);
	git(fixture.taskPath, ["add", "-A"]);
	git(fixture.taskPath, ["commit", "-m", "task work"]);
	git(fixture.taskPath, ["push", "origin", "main"]);
}

const GIT_ENV_KEYS = [
	"GIT_AUTHOR_NAME",
	"GIT_AUTHOR_EMAIL",
	"GIT_COMMITTER_NAME",
	"GIT_COMMITTER_EMAIL",
	"GIT_CONFIG_GLOBAL",
] as const;

describe("syncBaseBranchCheckout", () => {
	let temp: { path: string; cleanup: () => void };
	let previousEnv: Record<string, string | undefined>;

	beforeEach(() => {
		temp = createTempDir("kanban-base-branch-sync-");
		previousEnv = Object.fromEntries(GIT_ENV_KEYS.map((key) => [key, process.env[key]]));
		// `git stash` creates commits, so the module under test needs an identity too.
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

	it("fast-forwards a clean checkout to origin", async () => {
		const fixture = createFixture(temp.path);
		pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "new.txt"), "task\n"));

		const result = await syncBaseBranchCheckout({ repoPath: fixture.checkoutPath, baseRef: "main" });

		expect(result.outcome).toBe("fast-forwarded");
		expect(result.ok).toBe(true);
		expect(result.behindCount).toBe(1);
		expect(result.aheadCount).toBe(0);
		expect(result.preservedLocalEdits).toBe(false);
		expect(git(fixture.checkoutPath, ["rev-parse", "HEAD"])).toBe(git(fixture.taskPath, ["rev-parse", "HEAD"]));
	});

	it("keeps uncommitted edits that do not collide", async () => {
		const fixture = createFixture(temp.path);
		writeFileSync(join(fixture.checkoutPath, "notes.txt"), "local notes\n");
		pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "new.txt"), "task\n"));

		const result = await syncBaseBranchCheckout({ repoPath: fixture.checkoutPath, baseRef: "main" });

		expect(result.outcome).toBe("fast-forwarded");
		expect(result.preservedLocalEdits).toBe(true);
		expect(git(fixture.checkoutPath, ["status", "--porcelain"])).toContain("notes.txt");
	});

	it("stashes and re-applies edits when the incoming commit touches the same file", async () => {
		const fixture = createFixture(temp.path);
		writeFileSync(join(fixture.checkoutPath, "README.md"), "LOCAL\nline2\nline3\n");
		pushFromTask(fixture, (taskPath) => {
			appendFileSync(join(taskPath, "README.md"), "line4\n");
		});

		const result = await syncBaseBranchCheckout({ repoPath: fixture.checkoutPath, baseRef: "main" });

		expect(result.outcome).toBe("fast-forwarded-stashed");
		expect(result.ok).toBe(true);
		expect(result.preservedLocalEdits).toBe(true);
		expect(result.stashRef).toBeNull();
		expect(git(fixture.checkoutPath, ["stash", "list"])).toBe("");
		expect(git(fixture.checkoutPath, ["show", "HEAD:README.md"])).not.toContain("LOCAL");
		expect(git(fixture.checkoutPath, ["status", "--porcelain"])).toContain("README.md");
	});

	it("keeps the stash and reports a conflict when the edits cannot be re-applied", async () => {
		const fixture = createFixture(temp.path);
		writeFileSync(join(fixture.checkoutPath, "README.md"), "line1\nLOCAL\nline3\n");
		pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "README.md"), "line1\nTASK\nline3\n"));

		const result = await syncBaseBranchCheckout({ repoPath: fixture.checkoutPath, baseRef: "main" });

		expect(result.outcome).toBe("conflicted");
		expect(result.ok).toBe(false);
		expect(result.stashRef).toBeTruthy();
		// The checkout is rolled back to the new tip; the user's work lives in the stash.
		expect(git(fixture.checkoutPath, ["show", "HEAD:README.md"])).toBe("line1\nTASK\nline3");
		expect(git(fixture.checkoutPath, ["status", "--porcelain"])).toBe("");
		expect(git(fixture.checkoutPath, ["stash", "list"])).toContain("kanban-base-branch-sync");
	});

	it("refuses to sync a branch that has local commits", async () => {
		const fixture = createFixture(temp.path);
		writeFileSync(join(fixture.checkoutPath, "local.txt"), "mine\n");
		git(fixture.checkoutPath, ["add", "-A"]);
		git(fixture.checkoutPath, ["commit", "-m", "local work"]);
		const localHead = git(fixture.checkoutPath, ["rev-parse", "HEAD"]);
		pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "new.txt"), "task\n"));

		const result = await syncBaseBranchCheckout({ repoPath: fixture.checkoutPath, baseRef: "main" });

		expect(result.outcome).toBe("diverged");
		expect(result.ok).toBe(false);
		expect(result.aheadCount).toBe(1);
		expect(result.behindCount).toBe(1);
		expect(git(fixture.checkoutPath, ["rev-parse", "HEAD"])).toBe(localHead);
	});

	it("does nothing when the branch is not checked out anywhere", async () => {
		const fixture = createFixture(temp.path);

		const result = await syncBaseBranchCheckout({ repoPath: fixture.checkoutPath, baseRef: "feature/absent" });

		expect(result.outcome).toBe("not-checked-out");
		expect(result.path).toBeNull();
	});
});
