import { describe, expect, it } from "vitest";

import { buildTaskWorktreeContract } from "../../../src/prompts/task-worktree-contract";

const WORKTREE = "/Users/dev/.cline/worktrees/1234/casabot";
const REPO = "/Users/dev/projects/casabot";

describe("buildTaskWorktreeContract", () => {
	it("names the worktree, the base ref and the checkout that owns it", () => {
		const contract = buildTaskWorktreeContract({
			worktreePath: WORKTREE,
			repoPath: REPO,
			baseRef: "feature/thing",
		});

		expect(contract).toContain(WORKTREE);
		expect(contract).toContain(REPO);
		expect(contract).toContain("feature/thing");
	});

	it("warns that checking out the base ref fails on purpose", () => {
		const contract = buildTaskWorktreeContract({
			worktreePath: WORKTREE,
			repoPath: REPO,
			baseRef: "main",
		});

		expect(contract).toContain("git checkout main");
		expect(contract).toContain("therefore fails by design");
		expect(contract).toContain("Never work around that by changing directory");
	});

	it("puts the push-to-origin commands in the prompt", () => {
		const contract = buildTaskWorktreeContract({
			worktreePath: WORKTREE,
			repoPath: REPO,
			baseRef: "main",
		});

		expect(contract).toContain("git fetch origin");
		expect(contract).toContain("git push origin HEAD:refs/heads/main");
		// Moving a live worktree's HEAD is what destroyed task work before.
		expect(contract).not.toContain("git rebase origin/main");
		expect(contract).toContain("Never run git checkout, git switch, git reset, git stash or git clean");
	});

	it("asks for a commit and a push, never a publication", () => {
		const contract = buildTaskWorktreeContract({
			worktreePath: WORKTREE,
			repoPath: REPO,
			baseRef: "main",
		});

		expect(contract).toContain("Commit in this worktree, then push that commit");
		// The agent mirrors this wording in its own reports, so it says commit / push here.
		expect(contract?.toLowerCase()).not.toContain("publish");
	});

	it("falls back to resolving the main checkout when the repo path is unknown", () => {
		const contract = buildTaskWorktreeContract({
			worktreePath: WORKTREE,
			repoPath: null,
			baseRef: "main",
		});

		expect(contract).toContain("git worktree list --porcelain");
		expect(contract).not.toContain("checked out by the user at .");
	});

	it("returns null when the session has no worktree or no base ref", () => {
		expect(buildTaskWorktreeContract({ worktreePath: "  ", repoPath: REPO, baseRef: "main" })).toBeNull();
		expect(buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "" })).toBeNull();
	});
});
