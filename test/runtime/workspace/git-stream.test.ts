import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { runGitStreaming } from "../../../src/workspace/git-stream";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

describe("runGitStreaming", () => {
	let dir: { path: string; cleanup: () => void };

	beforeEach(() => {
		dir = createTempDir("kanban-git-stream-");
		execFileSync("git", ["init", "--initial-branch=main"], { cwd: dir.path, env: createGitTestEnv() });
	});

	afterEach(() => {
		dir.cleanup();
	});

	it("reports each output line while it runs", async () => {
		writeFileSync(join(dir.path, "file.txt"), "hello\n", "utf8");
		const lines: string[] = [];

		const result = await runGitStreaming(dir.path, ["status", "--porcelain"], {
			onLine: (line) => lines.push(line),
		});

		expect(result.ok).toBe(true);
		expect(result.stdout).toContain("file.txt");
		expect(lines.some((line) => line.includes("file.txt"))).toBe(true);
	});

	it("returns the same failure shape as runGit", async () => {
		const result = await runGitStreaming(dir.path, ["rev-parse", "--verify", "missing-ref"]);

		expect(result.ok).toBe(false);
		expect(result.exitCode).not.toBe(0);
		expect(result.error).toContain("Failed to run Git Command");
	});

	it("keeps stdout when asked not to trim it", async () => {
		const result = await runGitStreaming(dir.path, ["--version"], { trimStdout: false });

		expect(result.ok).toBe(true);
		expect(result.stdout.endsWith("\n")).toBe(true);
	});
});
