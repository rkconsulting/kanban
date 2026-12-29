import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runBaseBranchAutosync } from "../../../src/workspace/base-branch-autosync";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() }).trim();
}

/**
 * A project whose checkout is the branch, plus a bare origin. `runBaseBranchAutosync` decides from
 * what git reports, so every case is built the way the real thing arises: a pushed commit, a local
 * commit that is not on origin, or memory that could not be pushed.
 */
describe.sequential("runBaseBranchAutosync", () => {
	let home: { path: string; cleanup: () => void };
	let sandbox: { path: string; cleanup: () => void };
	let repoPath: string;
	let origin: string;
	let other: string;
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;

	beforeEach(() => {
		home = createTempDir("kanban-home-autosync-");
		sandbox = createTempDir("kanban-autosync-project-");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = home.path;
		process.env.USERPROFILE = home.path;

		origin = join(sandbox.path, "remotes", "app.git");
		mkdirSync(origin, { recursive: true });
		git(origin, ["init", "--bare", "--initial-branch=main"]);

		repoPath = join(sandbox.path, "app");
		mkdirSync(repoPath, { recursive: true });
		git(repoPath, ["init", "--initial-branch=main"]);
		writeFileSync(join(repoPath, "app.txt"), "app\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "initial"]);
		git(repoPath, ["remote", "add", "origin", origin]);
		git(repoPath, ["push", "--set-upstream", "origin", "main"]);

		// A second checkout that plays "another machine": it pushes commits the user's checkout
		// has not seen, which is exactly what a task landing in another project does.
		other = join(sandbox.path, "other");
		git(sandbox.path, ["clone", origin, other]);
	});

	afterEach(() => {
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

	function pushFromOtherMachine(message: string, file = "feature.txt"): string {
		writeFileSync(join(other, file), `${message}\n`, "utf8");
		git(other, ["add", "--all"]);
		git(other, ["commit", "-m", message]);
		git(other, ["push", "origin", "main"]);
		return git(other, ["rev-parse", "HEAD"]);
	}

	function checkoutHead(): string {
		return git(repoPath, ["rev-parse", "HEAD"]);
	}

	it("fast-forwards the checkout when origin moved", async () => {
		const pushed = pushFromOtherMachine("feature from another machine");

		const result = await runBaseBranchAutosync({ repoPath, baseRef: "main" });

		expect(result.outcome).toBe("fast-forwarded");
		expect(result.reconciled).toBe(false);
		expect(checkoutHead()).toBe(pushed);
	});

	it("leaves a divergence the user wrote alone and reports it", async () => {
		pushFromOtherMachine("incoming");
		writeFileSync(join(repoPath, "local.txt"), "mine\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "my own work"]);
		const before = checkoutHead();

		const result = await runBaseBranchAutosync({ repoPath, baseRef: "main" });

		expect(result.outcome).toBe("diverged");
		expect(result.reconciled).toBe(false);
		// Not rebased: the user's own commit is theirs to reconcile.
		expect(checkoutHead()).toBe(before);
	});

	// Kanban's own memory divergence is the sync's to *settle*: it pushes the memory commit onto
	// origin and moves the checkout itself, so the ladder no longer has to rebase anything.
	it("settles a divergence that is only Kanban's own memory", async () => {
		pushFromOtherMachine("incoming");
		mkdirSync(join(repoPath, ".kanban"), { recursive: true });
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "# memory\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "[UPD] update project memory"]);

		const result = await runBaseBranchAutosync({ repoPath, baseRef: "main" });

		expect(result.outcome).toBe("memory-settled");
		expect(result.reconciled).toBe(false);
		expect(git(repoPath, ["log", "-1", "--format=%s"])).toBe("[UPD] update project memory");
		expect(checkoutHead()).toBe(git(origin, ["rev-parse", "main"]));
		expect(git(origin, ["show", "main:.kanban/memory.md"])).toBe("# memory");
	});

	// What the ladder's own rebase is still for: a memory-only divergence the settle could not
	// move, because the user has uncommitted work in the way.
	it("rebases a memory-only divergence the settle could not move", async () => {
		pushFromOtherMachine("incoming");
		mkdirSync(join(repoPath, ".kanban"), { recursive: true });
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "# memory\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "[UPD] update project memory"]);
		writeFileSync(join(repoPath, "app.txt"), "app, edited\n", "utf8");

		const result = await runBaseBranchAutosync({ repoPath, baseRef: "main" });

		expect(result.outcome).toBe("reconciled-rebase");
		expect(result.reconciled).toBe(true);
		expect(git(repoPath, ["log", "-1", "--format=%s"])).toBe("[UPD] update project memory");
	});

	it("keeps the divergence when the memory-only rebase setting is off", async () => {
		pushFromOtherMachine("incoming");
		mkdirSync(join(repoPath, ".kanban"), { recursive: true });
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "# memory\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "[UPD] update project memory"]);
		// Uncommitted work: the settle declines, so the ladder is the one that has to be stopped.
		writeFileSync(join(repoPath, "app.txt"), "app, edited\n", "utf8");
		const before = checkoutHead();

		const result = await runBaseBranchAutosync({
			repoPath,
			baseRef: "main",
			autoRebaseMemoryOnlyDivergence: false,
		});

		expect(result.outcome).toBe("diverged");
		expect(result.reconciled).toBe(false);
		expect(checkoutHead()).toBe(before);
	});

	it("does nothing when the checkout is already current", async () => {
		const result = await runBaseBranchAutosync({ repoPath, baseRef: "main" });

		expect(result.outcome).toBe("up-to-date");
		expect(result.detail).toBeNull();
	});

	it("reports a branch that is not checked out anywhere instead of failing", async () => {
		const result = await runBaseBranchAutosync({ repoPath, baseRef: "release/2.0" });

		expect(result.outcome).toBe("not-checked-out");
		expect(result.reconciled).toBe(false);
	});
});
