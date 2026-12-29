// The memory commit is built in a temporary index and the checkout is moved only once origin has
// the commit. Both halves exist because the old landing moved the branch first: a rejected push
// left the index describing a tree no ref pointed at (a landed commit showing up as staged
// reverts) and the local memory commit gone.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createMemoryCommit, moveCheckoutToCommit } from "../../../src/memory/memory-push-commit";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

const MEMORY_PATH = ".kanban/memory.md";

function git(cwd: string, args: string[]): string {
	const result = spawnSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() });
	if (result.status !== 0) {
		throw new Error([`git ${args.join(" ")} failed in ${cwd}`, result.stdout, result.stderr].join("\n"));
	}
	return result.stdout.trim();
}

/** A repository with one commit. The identity is stored, because the module commits with the
 * runtime's own git env rather than the test's. */
function createRepo(root: string, name: string): string {
	const repoPath = join(root, name);
	mkdirSync(join(repoPath, ".kanban"), { recursive: true });
	git(repoPath, ["init", "--initial-branch=main"]);
	writeFileSync(join(repoPath, "app.txt"), "app\n", "utf8");
	writeFileSync(join(repoPath, MEMORY_PATH), "- base fact\n", "utf8");
	git(repoPath, ["add", "--all"]);
	git(repoPath, ["commit", "-m", "initial"]);
	git(repoPath, ["config", "user.name", "Test"]);
	git(repoPath, ["config", "user.email", "test@test.com"]);
	return repoPath;
}

function memoryCommit(repoPath: string, content: string) {
	return createMemoryCommit({
		path: repoPath,
		parent: git(repoPath, ["rev-parse", "HEAD"]),
		base: git(repoPath, ["rev-parse", "HEAD"]),
		memoryPath: MEMORY_PATH,
		content,
		message: "[UPD] update project memory",
	});
}

describe("createMemoryCommit", () => {
	let temp: { path: string; cleanup: () => void };
	let repoPath: string;

	beforeEach(() => {
		temp = createTempDir("kanban-memory-commit-");
		repoPath = createRepo(temp.path, "repo");
	});

	afterEach(() => {
		temp.cleanup();
	});

	it("builds the commit without touching the user's index or worktree", async () => {
		// Work of the user's sitting in the index: the landing must neither commit nor disturb it.
		writeFileSync(join(repoPath, "app.txt"), "app, edited\n", "utf8");
		git(repoPath, ["add", "app.txt"]);
		const headBefore = git(repoPath, ["rev-parse", "HEAD"]);
		const statusBefore = git(repoPath, ["status", "--porcelain"]);

		const created = await memoryCommit(repoPath, "- base fact\n- new fact\n");

		expect(created.ok).toBe(true);
		if (!created.ok) {
			return;
		}
		// The commit exists in the object store, on top of HEAD, with the memory change only.
		expect(git(repoPath, ["rev-parse", `${created.commit}^`])).toBe(headBefore);
		expect(git(repoPath, ["show", `${created.commit}:${MEMORY_PATH}`])).toContain("new fact");
		expect(git(repoPath, ["show", `${created.commit}:app.txt`])).toBe("app");
		// And the checkout is exactly as it was found.
		expect(git(repoPath, ["rev-parse", "HEAD"])).toBe(headBefore);
		expect(git(repoPath, ["status", "--porcelain"])).toBe(statusBefore);
	});
});

describe("moveCheckoutToCommit", () => {
	let temp: { path: string; cleanup: () => void };
	let repoPath: string;

	beforeEach(() => {
		temp = createTempDir("kanban-checkout-move-");
		repoPath = createRepo(temp.path, "repo");
	});

	afterEach(() => {
		temp.cleanup();
	});

	it("moves the checkout onto the memory commit and leaves it clean", async () => {
		const created = await memoryCommit(repoPath, "- base fact\n- new fact\n");
		if (!created.ok) {
			throw new Error(created.error);
		}

		const moved = await moveCheckoutToCommit({ path: repoPath, baseRef: "main", commit: created.commit });

		expect(moved.ok).toBe(true);
		expect(git(repoPath, ["rev-parse", "HEAD"])).toBe(created.commit);
		expect(git(repoPath, ["status", "--porcelain"])).toBe("");
		expect(git(repoPath, ["show", "HEAD:.kanban/memory.md"])).toContain("new fact");
	});

	// A `reset --hard` over uncommitted work throws work away. The staged revert of a landed
	// commit is what a bad landing left behind, and this gate refuses to move over it.
	it("refuses to move a checkout that has uncommitted work of its own", async () => {
		const head = git(repoPath, ["rev-parse", "HEAD"]);
		const created = await memoryCommit(repoPath, "- base fact\n- new fact\n");
		if (!created.ok) {
			throw new Error(created.error);
		}
		writeFileSync(join(repoPath, "app.txt"), "app, edited\n", "utf8");
		git(repoPath, ["add", "app.txt"]);
		const statusBefore = git(repoPath, ["status", "--porcelain"]);

		const moved = await moveCheckoutToCommit({ path: repoPath, baseRef: "main", commit: created.commit });

		expect(moved.ok).toBe(false);
		if (moved.ok) {
			return;
		}
		expect(moved.reason).toBe("checkout_dirty");
		expect(moved.detail).toContain("app.txt");
		expect(git(repoPath, ["rev-parse", "HEAD"])).toBe(head);
		expect(git(repoPath, ["status", "--porcelain"])).toBe(statusBefore);
	});

	it("allows a dirty memory file, which the commit being moved to already carries", async () => {
		const created = await memoryCommit(repoPath, "- base fact\n- new fact\n");
		if (!created.ok) {
			throw new Error(created.error);
		}
		writeFileSync(join(repoPath, MEMORY_PATH), "- base fact\n- new fact\n", "utf8");

		const moved = await moveCheckoutToCommit({ path: repoPath, baseRef: "main", commit: created.commit });

		expect(moved.ok).toBe(true);
		expect(git(repoPath, ["status", "--porcelain"])).toBe("");
	});

	it("refuses when the branch is not the one checked out here", async () => {
		const head = git(repoPath, ["rev-parse", "HEAD"]);

		const moved = await moveCheckoutToCommit({ path: repoPath, baseRef: "other", commit: head });

		expect(moved.ok).toBe(false);
		if (moved.ok) {
			return;
		}
		expect(moved.reason).toBe("checkout_not_on_branch");
	});
});
