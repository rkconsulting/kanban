import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runDeterministicReview } from "../../../src/review/task-review";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

function git(cwd: string, args: string[]): string {
	return execFileSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() }).trim();
}

describe("runDeterministicReview", () => {
	let repo: { path: string; cleanup: () => void };

	function commit(files: Record<string, string>, message: string): string {
		for (const [path, content] of Object.entries(files)) {
			const fullPath = join(repo.path, path);
			mkdirSync(dirname(fullPath), { recursive: true });
			writeFileSync(fullPath, content, "utf8");
		}
		git(repo.path, ["add", "--all"]);
		git(repo.path, ["commit", "-m", message]);
		return git(repo.path, ["rev-parse", "HEAD"]);
	}

	beforeEach(() => {
		repo = createTempDir("kanban-task-review-");
		git(repo.path, ["init", "--initial-branch=main"]);
		commit(
			{
				"package.json": JSON.stringify({ name: "app", version: "1.0.0" }, null, 2) + "\n",
				"src/a.ts": "export const a = 1;\n",
				"test/a.test.ts": "it('a', () => {});\n",
			},
			"initial",
		);
	});

	afterEach(() => {
		repo.cleanup();
	});

	it("passes a commit that changed source and its test", async () => {
		const commitId = commit(
			{ "src/a.ts": "export const a = 2;\n", "test/a.test.ts": "it('a', () => { expect(2).toBe(2); });\n" },
			"change",
		);

		const review = await runDeterministicReview({ worktreePath: repo.path, commitId });

		expect(review.verdict).toBe("ok");
		expect(review.checks.find((entry) => entry.id === "changed-files")?.status).toBe("pass");
	});

	it("fails on a focused test, because it silently disables the suite", async () => {
		const commitId = commit({ "test/a.test.ts": "it.only('a', () => {});\n" }, "focus");

		const review = await runDeterministicReview({ worktreePath: repo.path, commitId });

		expect(review.verdict).toBe("needs_fix");
		expect(review.checks.find((entry) => entry.id === "focused-tests")?.message).toContain("test/a.test.ts");
	});

	it("asks for a human when source changed without a test", async () => {
		const commitId = commit({ "src/a.ts": "export const a = 3;\n" }, "source only");

		const review = await runDeterministicReview({ worktreePath: repo.path, commitId });

		expect(review.verdict).toBe("needs_human");
		expect(review.checks.some((entry) => entry.id === "tests-touched" && entry.status === "warn")).toBe(true);
	});

	it("flags a package.json change without a version bump", async () => {
		const commitId = commit(
			{ "package.json": JSON.stringify({ name: "app", version: "1.0.0", private: true }, null, 2) + "\n" },
			"manifest",
		);

		const review = await runDeterministicReview({ worktreePath: repo.path, commitId });

		expect(review.checks.some((entry) => entry.id === "version-bump" && entry.status === "warn")).toBe(true);
	});

	it("flags debug output left in source", async () => {
		const commitId = commit(
			{ "src/a.ts": "console.log('debug');\nexport const a = 4;\n", "test/a.test.ts": "it('a', () => {});\n" },
			"debug",
		);

		const review = await runDeterministicReview({ worktreePath: repo.path, commitId });

		expect(review.checks.some((entry) => entry.id === "debug-leftovers" && entry.status === "warn")).toBe(true);
	});
});
