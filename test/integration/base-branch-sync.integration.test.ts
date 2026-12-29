import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { lockedFileSystem } from "../../src/fs/locked-file-system";
import { unionMergeMemory } from "../../src/memory/project-memory-merge";
import { syncBaseBranchCheckout } from "../../src/workspace/base-branch-sync";
import { getSyncLock } from "../../src/workspace/base-branch-sync-git";
import { createGitTestEnv } from "../utilities/git-env";
import { createTempDir } from "../utilities/temp-dir";

/** The real deterministic merge, so a settle keeps both sides' facts without a model call. */
const mergeByUnion = async ({ ours, theirs }: { ours: string; theirs: string }) => ({
	content: unionMergeMemory(ours, theirs),
	source: "union" as const,
	compacted: false,
	error: null,
});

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
	mkdirSync(join(seedPath, ".kanban"), { recursive: true });
	writeFileSync(join(seedPath, ".kanban", "memory.md"), "- base fact\n");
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
		// The user's own commit is never Kanban's to move.
		expect(result.memoryOnly).toBe(false);
		expect(git(fixture.checkoutPath, ["rev-parse", "HEAD"])).toBe(localHead);
	});

	it("does nothing when the branch is not checked out anywhere", async () => {
		const fixture = createFixture(temp.path);

		const result = await syncBaseBranchCheckout({ repoPath: fixture.checkoutPath, baseRef: "feature/absent" });

		expect(result.outcome).toBe("not-checked-out");
		expect(result.path).toBeNull();
	});

	// Kanban's own memory commit must never be what blocks a fast-forward: the sync lands it.
	it("settles a checkout that is only ahead by project memory", async () => {
		const fixture = createFixture(temp.path);
		writeFileSync(join(fixture.checkoutPath, ".kanban", "memory.md"), "- base fact\n- local fact\n");
		git(fixture.checkoutPath, ["add", "-A"]);
		git(fixture.checkoutPath, ["commit", "-m", "[UPD] update project memory"]);

		const result = await syncBaseBranchCheckout({
			repoPath: fixture.checkoutPath,
			baseRef: "main",
			deps: { mergeMemory: mergeByUnion },
		});

		expect(result.outcome).toBe("memory-settled");
		expect(result.ok).toBe(true);
		expect(result.aheadCount).toBe(0);
		expect(result.behindCount).toBe(0);
		expect(git(fixture.checkoutPath, ["show", "HEAD:.kanban/memory.md"])).toContain("local fact");
		git(fixture.taskPath, ["fetch", "origin"]);
		expect(git(fixture.checkoutPath, ["rev-parse", "HEAD"])).toBe(
			git(fixture.taskPath, ["rev-parse", "origin/main"]),
		);
	});

	it("settles a memory-only divergence and brings the landed work along", async () => {
		const fixture = createFixture(temp.path);
		writeFileSync(join(fixture.checkoutPath, ".kanban", "memory.md"), "- base fact\n- local fact\n");
		git(fixture.checkoutPath, ["add", "-A"]);
		git(fixture.checkoutPath, ["commit", "-m", "[UPD] update project memory"]);
		pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "new.txt"), "task\n"));

		const result = await syncBaseBranchCheckout({
			repoPath: fixture.checkoutPath,
			baseRef: "main",
			deps: { mergeMemory: mergeByUnion },
		});

		expect(result.outcome).toBe("memory-settled");
		expect(result.aheadCount).toBe(0);
		expect(result.behindCount).toBe(0);
		// Neither side lost anything: the landed file arrived and the memory kept its fact.
		expect(git(fixture.checkoutPath, ["show", "HEAD:new.txt"])).toBe("task");
		expect(git(fixture.checkoutPath, ["show", "HEAD:.kanban/memory.md"])).toContain("local fact");
	});

	it("reports a memory push that keeps failing instead of staying silent", async () => {
		const fixture = createFixture(temp.path);
		pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "new.txt"), "task\n"));
		writeFileSync(join(fixture.checkoutPath, ".kanban", "memory.md"), "- base fact\n- local fact\n");
		git(fixture.checkoutPath, ["add", "-A"]);
		git(fixture.checkoutPath, ["commit", "-m", "[UPD] update project memory"]);
		// Origin refuses every push from here on: a protected branch, an expired credential.
		const hookPath = join(temp.path, "origin.git", "hooks", "pre-receive");
		writeFileSync(hookPath, "#!/bin/sh\nexit 1\n");
		chmodSync(hookPath, 0o755);

		const runSync = async () =>
			await syncBaseBranchCheckout({
				repoPath: fixture.checkoutPath,
				baseRef: "main",
				deps: { mergeMemory: mergeByUnion },
			});
		const first = await runSync();
		const second = await runSync();
		const third = await runSync();

		// The first two attempts stay quiet: a race with a land looks exactly like this.
		expect(first.outcome).toBe("diverged");
		expect(first.error).toBeUndefined();
		expect(second.outcome).toBe("diverged");
		expect(second.error).toBeUndefined();
		// The third says what happened, and origin still holds only the task's commit.
		expect(third.outcome).toBe("diverged");
		expect(third.memoryOnly).toBe(true);
		expect(third.message).toContain("3 attempts");
		expect(third.error).toBeTruthy();
		expect(git(fixture.taskPath, ["log", "--format=%s", "origin/main"]).split("\n")).toEqual(["task work", "init"]);
	});

	// The reported checkout: a staged revert of a landed commit disabled Kanban's own memory
	// landing forever, and the sync said only "local commits that are not on origin".
	it("names why Kanban's own memory commit could not be settled", async () => {
		const fixture = createFixture(temp.path);
		writeFileSync(join(fixture.checkoutPath, ".kanban", "memory.md"), "- base fact\n- local fact\n");
		git(fixture.checkoutPath, ["add", "-A"]);
		git(fixture.checkoutPath, ["commit", "-m", "[UPD] update project memory"]);
		pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "new.txt"), "task\n"));
		writeFileSync(join(fixture.checkoutPath, "README.md"), "line1\nedited\nline3\n");
		git(fixture.checkoutPath, ["add", "README.md"]);
		const headBefore = git(fixture.checkoutPath, ["rev-parse", "HEAD"]);
		const statusBefore = git(fixture.checkoutPath, ["status", "--porcelain"]);

		const result = await syncBaseBranchCheckout({
			repoPath: fixture.checkoutPath,
			baseRef: "main",
			deps: { mergeMemory: mergeByUnion },
		});

		expect(result.outcome).toBe("diverged");
		expect(result.memoryOnly).toBe(true);
		expect(result.memorySettleSkipped).toBe("user_changes_in_checkout");
		expect(result.message).toContain("could not settle its own memory commit");
		expect(result.message).toContain("uncommitted changes");
		// The user's checkout is exactly as it was found: nothing was moved or rewritten.
		expect(git(fixture.checkoutPath, ["rev-parse", "HEAD"])).toBe(headBefore);
		expect(git(fixture.checkoutPath, ["status", "--porcelain"])).toBe(statusBefore);
	});

	it("reports another operation holding the repository instead of a failure", async () => {
		const fixture = createFixture(temp.path);
		const headBefore = git(fixture.checkoutPath, ["rev-parse", "HEAD"]);
		pushFromTask(fixture, (taskPath) => writeFileSync(join(taskPath, "new.txt"), "task\n"));
		const busy = Object.assign(new Error("Lock file is already being held"), { code: "ELOCKED" });
		const spy = vi.spyOn(lockedFileSystem, "withLock").mockRejectedValueOnce(busy);
		try {
			const result = await syncBaseBranchCheckout({ repoPath: fixture.checkoutPath, baseRef: "main" });

			expect(result.outcome).toBe("lock-busy");
			expect(result.ok).toBe(false);
			expect(result.error).toBeUndefined();
			expect(result.message).toContain("Another Kanban operation");
			expect(git(fixture.checkoutPath, ["rev-parse", "HEAD"])).toBe(headBefore);
		} finally {
			spy.mockRestore();
		}
	});

	it("gives a held sync lock a retry budget that outlasts a memory push", async () => {
		const fixture = createFixture(temp.path);

		const lock = await getSyncLock(fixture.checkoutPath);

		// The default budget (200 x 25-50 ms) was shorter than one memory commit plus push, so a
		// land finishing during one gave up with "Lock file is already being held".
		expect(lock.retries).toMatchObject({ retries: 600 });
	});
});
