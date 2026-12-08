// Kanban's own memory commits are pushed, so the user's checkout never sits one commit
// ahead of origin waiting to become a divergence. The gate is what makes that safe: only
// when *every* local commit is Kanban's, and only a fast-forward unless origin's tip is a
// memory-only commit too (then the two are squashed under a lease).
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { pushMemoryOnlyCommits } from "../../../src/memory/memory-only-push";
import { createGitTestEnv } from "../../utilities/git-env";
import { createTempDir } from "../../utilities/temp-dir";

function git(cwd: string, args: string[]): string {
	const result = spawnSync("git", args, { cwd, encoding: "utf8", env: createGitTestEnv() });
	if (result.status !== 0) {
		throw new Error([`git ${args.join(" ")} failed in ${cwd}`, result.stdout, result.stderr].join("\n"));
	}
	return result.stdout.trim();
}

describe("pushMemoryOnlyCommits", () => {
	let home: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;
	let repoPath: string;
	let origin: string;

	beforeEach(() => {
		home = createTempDir("kanban-memory-push-");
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
		writeFileSync(join(repoPath, "app.txt"), "app\n", "utf8");
		writeFileSync(join(repoPath, ".kanban", "memory.md"), "- base fact\n", "utf8");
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

	const commitMemory = (content: string) => {
		writeFileSync(join(repoPath, ".kanban", "memory.md"), content, "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "[UPD] update project memory"]);
	};

	it("pushes a memory-only commit so the checkout is not left ahead", async () => {
		commitMemory("- base fact\n- local fact\n");

		const result = await pushMemoryOnlyCommits({ path: repoPath });

		expect(result.pushed).toBe(true);
		expect(result.squashed).toBe(false);
		expect(git(origin, ["show", "main:.kanban/memory.md"])).toContain("local fact");
	});

	it("refuses to push when the user has work of their own in the ahead set", async () => {
		writeFileSync(join(repoPath, "app.txt"), "app, edited\n", "utf8");
		git(repoPath, ["add", "--all"]);
		git(repoPath, ["commit", "-m", "real work"]);

		const result = await pushMemoryOnlyCommits({ path: repoPath });

		expect(result.pushed).toBe(false);
		// Origin still holds only the original commit.
		expect(git(origin, ["log", "--format=%s", "main"]).split("\n")).toEqual(["initial"]);
	});

	it("squashes into a memory-only origin tip instead of adding a second memory commit", async () => {
		commitMemory("- base fact\n- first local fact\n");
		expect((await pushMemoryOnlyCommits({ path: repoPath })).pushed).toBe(true);
		// Origin's tip is now a memory-only commit, and the local memory moves again.
		commitMemory("- base fact\n- first local fact\n- second local fact\n");

		const result = await pushMemoryOnlyCommits(
			{ path: repoPath },
			{
				mergeMemory: async ({ ours, theirs }) => ({
					content: `${ours.trimEnd()}\n- merged fact\n${theirs.trim()}\n`,
					source: "llm" as const,
					compacted: false,
					error: null,
				}),
			},
		);

		expect(result.pushed).toBe(true);
		expect(result.squashed).toBe(true);
		// One memory commit on top of the original, not a stack of three.
		expect(git(origin, ["log", "--format=%s", "main"]).split("\n")).toEqual([
			"[UPD] update project memory",
			"initial",
		]);
		const landed = git(origin, ["show", "main:.kanban/memory.md"]);
		expect(landed).toContain("second local fact");
		expect(landed).toContain("merged fact");
	});
});
