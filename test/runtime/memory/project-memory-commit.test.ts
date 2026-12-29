// Automatic memory passes are worthless if the rewritten `.kanban/memory.md`
// only ever sits in the working tree. These tests pin the commit behaviour: one
// path-limited commit, no hooks, and nothing else in the user's checkout touched.
import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { commitProjectMemory } from "../../../src/memory/project-memory-commit";
import { saveProjectMemoryContent } from "../../../src/memory/project-memory-store";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

function git(cwd: string, args: string[]): string {
	const result = spawnSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() });
	if (result.status !== 0) {
		throw new Error([`git ${args.join(" ")} failed in ${cwd}`, result.stdout, result.stderr].join("\n"));
	}
	return result.stdout.trim();
}

function createRepository(path: string): void {
	git(path, ["init", "-b", "main"]);
	git(path, ["config", "user.email", "test@test.com"]);
	git(path, ["config", "user.name", "Test"]);
	// A developer's global config must not decide whether the memory commit lands.
	git(path, ["config", "commit.gpgsign", "false"]);
	writeFileSync(join(path, "README.md"), "# repo\n");
	git(path, ["add", "."]);
	git(path, ["commit", "-m", "init"]);
}

describe("commitProjectMemory", () => {
	let repoDir: { path: string; cleanup: () => void };

	beforeEach(() => {
		repoDir = createTempDir("kanban-memory-commit-");
		createRepository(repoDir.path);
	});

	afterEach(() => {
		repoDir.cleanup();
	});

	it("commits only the memory file and leaves unrelated work alone", async () => {
		await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- tests use vitest\n");
		writeFileSync(join(repoDir.path, "README.md"), "# repo (edited)\n");

		const result = await commitProjectMemory(repoDir.path);

		expect(result).toEqual({
			committed: true,
			commit: expect.stringMatching(/^[0-9a-f]{7,}$/),
			skipReason: null,
			error: null,
		});
		expect(git(repoDir.path, ["show", "--name-only", "--pretty=format:", "HEAD"]).split("\n")).toEqual([
			".kanban/memory.md",
		]);
		const status = git(repoDir.path, ["status", "--porcelain"]);
		expect(status).toContain("README.md");
		expect(status).not.toContain("memory.md");
	});

	it("skips when the memory did not change", async () => {
		await saveProjectMemoryContent(repoDir.path, "# Memory\n");
		await commitProjectMemory(repoDir.path);

		const result = await commitProjectMemory(repoDir.path);

		expect(result).toEqual({ committed: false, commit: null, skipReason: "no_memory_changes", error: null });
		expect(git(repoDir.path, ["rev-list", "--count", "HEAD"])).toBe("2");
	});

	it("skips when git ignores the memory directory", async () => {
		writeFileSync(join(repoDir.path, ".gitignore"), ".kanban/\n");
		await saveProjectMemoryContent(repoDir.path, "# Memory\n");

		const result = await commitProjectMemory(repoDir.path);

		expect(result).toEqual({
			committed: false,
			commit: null,
			skipReason: "memory_ignored_by_git",
			error: null,
		});
		expect(git(repoDir.path, ["rev-list", "--count", "HEAD"])).toBe("1");
	});

	it("skips while a git operation is in progress", async () => {
		const head = git(repoDir.path, ["rev-parse", "HEAD"]);
		writeFileSync(join(repoDir.path, ".git", "MERGE_HEAD"), `${head}\n`);
		await saveProjectMemoryContent(repoDir.path, "# Memory\n");

		const result = await commitProjectMemory(repoDir.path);

		expect(result).toEqual({
			committed: false,
			commit: null,
			skipReason: "git_operation_in_progress",
			error: null,
		});
	});

	it("skips outside a git work tree", async () => {
		const plainDir = createTempDir("kanban-memory-plain-");
		try {
			expect(await commitProjectMemory(plainDir.path)).toEqual({
				committed: false,
				commit: null,
				skipReason: "not_a_git_repository",
				error: null,
			});
		} finally {
			plainDir.cleanup();
		}
	});

	it("tags the memory commit with the [UPD] convention", async () => {
		await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- one\n");

		const result = await commitProjectMemory(repoDir.path);

		expect(result.committed).toBe(true);
		expect(git(repoDir.path, ["log", "-1", "--format=%s"])).toBe("[UPD] update project memory");
	});

	it("never rewrites an earlier memory commit", async () => {
		await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- one\n");
		await commitProjectMemory(repoDir.path);
		const first = git(repoDir.path, ["rev-parse", "HEAD"]);

		await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- one\n- two\n");
		const second = await commitProjectMemory(repoDir.path);

		expect(second.committed).toBe(true);
		// A new commit every pass: the previous one is never amended, so a commit that is already
		// on origin cannot be rewritten here. Folding a run of them is the push path's job.
		expect(git(repoDir.path, ["rev-list", "--count", "HEAD"])).toBe("3");
		expect(git(repoDir.path, ["rev-parse", "HEAD~1"])).toBe(first);
		expect(
			git(repoDir.path, ["show", "--name-only", "--pretty=format:", "HEAD"]).split("\n").filter(Boolean),
		).toEqual([".kanban/memory.md"]);
		expect(git(repoDir.path, ["show", "HEAD:.kanban/memory.md"])).toContain("- two");
	});

	it("keeps unrelated staged work staged while committing memory", async () => {
		await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- one\n");
		await commitProjectMemory(repoDir.path);
		writeFileSync(join(repoDir.path, "README.md"), "# repo (edited)\n");
		git(repoDir.path, ["add", "README.md"]);

		await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- one\n- two\n");
		await commitProjectMemory(repoDir.path);

		expect(git(repoDir.path, ["rev-list", "--count", "HEAD"])).toBe("3");
		expect(
			git(repoDir.path, ["show", "--name-only", "--pretty=format:", "HEAD"]).split("\n").filter(Boolean),
		).toEqual([".kanban/memory.md"]);
		const status = git(repoDir.path, ["status", "--porcelain"]);
		expect(status).toContain("README.md");
		expect(status).not.toContain("memory.md");
	});

	it("starts a new memory commit once real work sits on top", async () => {
		await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- one\n");
		await commitProjectMemory(repoDir.path);
		writeFileSync(join(repoDir.path, "README.md"), "# repo (work)\n");
		git(repoDir.path, ["add", "README.md"]);
		git(repoDir.path, ["commit", "-m", "work"]);

		await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- one\n- two\n");
		const result = await commitProjectMemory(repoDir.path);

		expect(result.committed).toBe(true);
		// init + memory + work + a fresh memory commit.
		expect(git(repoDir.path, ["rev-list", "--count", "HEAD"])).toBe("4");
		expect(git(repoDir.path, ["log", "-1", "--format=%s"])).toBe("[UPD] update project memory");
	});

	it("does not amend a memory commit that is already pushed", async () => {
		const remoteDir = createTempDir("kanban-memory-remote-");
		try {
			git(remoteDir.path, ["init", "--bare", "-b", "main"]);
			git(repoDir.path, ["remote", "add", "origin", remoteDir.path]);
			await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- one\n");
			await commitProjectMemory(repoDir.path);
			git(repoDir.path, ["push", "-u", "origin", "main"]);

			await saveProjectMemoryContent(repoDir.path, "# Memory\n\n- one\n- two\n");
			const result = await commitProjectMemory(repoDir.path);

			expect(result.committed).toBe(true);
			// A new commit on top, not a rewrite of the published one.
			expect(git(repoDir.path, ["rev-list", "--count", "HEAD"])).toBe("3");
			expect(git(repoDir.path, ["rev-list", "--count", "origin/main..HEAD"])).toBe("1");
		} finally {
			remoteDir.cleanup();
		}
	});
});
