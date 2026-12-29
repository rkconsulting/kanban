// A pending project-memory file must survive a branch move instead of stashing into a
// conflict, and the move must still succeed - that pairing is what stopped `⇅` from
// working at all in a checkout whose memory pass had run.
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runGit } from "../../../src/workspace/git-utils";
import { runWithMemoryCarried } from "../../../src/workspace/memory-safe-checkout";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

function git(cwd: string, args: string[]): string {
	const result = spawnSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() });
	if (result.status !== 0) {
		throw new Error([`git ${args.join(" ")} failed in ${cwd}`, result.stdout, result.stderr].join("\n"));
	}
	return result.stdout.trim();
}

describe("runWithMemoryCarried", () => {
	let home: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;
	let repoPath: string;
	let origin: string;

	beforeEach(() => {
		home = createTempDir("kanban-memory-safe-checkout-");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = home.path;
		process.env.USERPROFILE = home.path;

		origin = join(home.path, "remotes", "app.git");
		mkdirSync(origin, { recursive: true });
		git(origin, ["init", "--bare", "--initial-branch=main"]);

		repoPath = join(home.path, "projects", "app");
		mkdirSync(join(repoPath, ".kanban"), { recursive: true });
		git(repoPath, ["init", "--initial-branch=main"]);
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "- base fact\n", "utf8");
		writeFileSync(join(repoPath, "app.txt"), "app\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "initial"]);
		git(repoPath, ["remote", "add", "origin", origin]);
		git(repoPath, ["push", "--set-upstream", "origin", "main"]);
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
	});

	const mergeByUnion = async ({ ours, theirs }: { ours: string; theirs: string }) => ({
		content: `${ours.trimEnd()}\n${theirs.trim()}\n`,
		source: "union" as const,
		compacted: false,
		error: null,
	});

	it("carries a pending memory file through a fast-forward and keeps the merge", async () => {
		// Origin gets a memory commit from somewhere else while this checkout is dirty.
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "- base fact\n- remote fact\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "[UPD] update project memory"]);
		git(repoPath, ["push", "origin", "main"]);
		const behind = git(repoPath, ["rev-parse", "HEAD~1"]);
		git(repoPath, ["reset", "--hard", behind]);

		// The local memory pass wrote its own version, and the user is mid-edit elsewhere.
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "- base fact\n- local fact\n", "utf8");
		writeFileSync(join(repoPath, "app.txt"), "app, edited\n", "utf8");

		const { result, memory } = await runWithMemoryCarried({
			checkoutPath: repoPath,
			operation: async () => {
				const merged = await runGit(repoPath, ["merge", "--ff-only", "origin/main"]);
				return { ok: merged.ok };
			},
			deps: {
				mergeMemory: mergeByUnion,
				pushMemory: async () => ({
					pushed: false,
					settled: false,
					squashed: false,
					baseRef: "main",
					commit: null,
					error: null,
					skipped: null,
				}),
			},
		});

		expect(result.ok).toBe(true);
		expect(memory?.carried).toBe(true);
		expect(memory?.merged).toBe(true);
		// Both sides' facts are in the file, and the merge was committed, not left dirty.
		const content = readFileSync(join(repoPath, ".kanban", "memory.md"), "utf8");
		expect(content).toContain("local fact");
		expect(content).toContain("remote fact");
		expect(git(repoPath, ["log", "-1", "--format=%s"])).toBe("[UPD] update project memory");
		// The user's unrelated edit is untouched.
		expect(readFileSync(join(repoPath, "app.txt"), "utf8")).toBe("app, edited\n");
	});

	it("leaves a clean checkout alone", async () => {
		const operation = async () => ({ ok: true });
		const { memory } = await runWithMemoryCarried({ checkoutPath: repoPath, operation });

		expect(memory).toBeNull();
	});
});
