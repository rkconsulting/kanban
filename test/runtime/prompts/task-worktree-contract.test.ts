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

	it("prefers the kanban task land tool over hand-run git against a base checkout", () => {
		const contract = buildTaskWorktreeContract({
			worktreePath: WORKTREE,
			repoPath: REPO,
			baseRef: "main",
		});

		expect(contract).toContain("kanban task land");
		// No hand-run push into a base checkout: Kanban owns the base ref.
		expect(contract).not.toContain("git push origin HEAD:refs/heads/main");
		// Moving a live worktree's HEAD is what destroyed task work before, so no hand-run
		// rebase command is ever shipped - Kanban does the integration itself.
		expect(contract).not.toContain("git rebase origin/main");
		expect(contract).toContain("Never run git rebase, git merge or git push yourself");
		expect(contract).toContain("Never run git checkout, git switch, git reset, git stash or git clean");
	});

	it("lets the agent refresh and read origin without moving a branch", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		// Reading what landed is not a git move: it changes no HEAD and no working tree, and it is
		// how an agent finds out that the work it builds on has already landed.
		expect(text).toContain("git fetch origin main");
		expect(text).toContain("git show origin/main:<path>");
		expect(text).toContain("adapt your own files");
		// Bounded: a prune would delete refs the checkout and the runtime read.
		expect(text).toContain("no `--prune`, no `--all`");
		// The integration still belongs to Kanban, and no copyable rebase command ships.
		expect(text).not.toContain("git rebase origin/main");
		expect(text).toContain("git pull");
	});

	it("points a waiting task at a dependency instead of git", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		// A "this has to wait for that card" request is board structure, not a git problem.
		expect(text).toContain("kanban task link --task-id");
		expect(text).toContain("--linked-task-id");
		// Dependencies change what the user can start, so an agent never invents one.
		expect(text).toContain("on your own initiative");
	});

	it("asks for a commit and a push, never a publication", () => {
		const contract = buildTaskWorktreeContract({
			worktreePath: WORKTREE,
			repoPath: REPO,
			baseRef: "main",
		});

		// The tool commits, integrates and pushes; the wording still never says "publish".
		expect(contract).toContain("pushes the result");
		expect(contract).toContain("integrates main from origin");
		expect(contract?.toLowerCase()).not.toContain("publish");
	});

	it("names a conflict as a paused rebase and teaches the shared resolution policy", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		// The paused framing is what makes the loop safe to follow: nothing was lost.
		expect(text).toContain("PAUSED in this worktree");
		expect(text).toContain("It resumes the integration and pushes");
		expect(text).toContain("Never run git rebase --abort");
		// The same policy the divergence hand-off uses.
		expect(text).toContain("Keep both the incoming change and the local intent");
		expect(text).toContain("take that version and re-apply your change on top");
	});

	it("tells the agent to land through the task_land tool with its sections", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		expect(text).toContain("task_land");
		expect(text).toContain("whatChanged");
		expect(text).toContain("acceptance");
	});

	it("says the shell's 30-second cut-off is not a land failure", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		// The land runs inside Kanban, so a killed caller proves nothing about the work.
		expect(text).toContain("cut off after 30 seconds");
		expect(text).toContain("Command timed out after 30000ms");
		expect(text).toContain("is not a land failure");
		expect(text).toContain("Never mark the task blocked because of it");
		expect(text).toContain("kanban task land --status");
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

	it("keeps the perimeter to the worktree when nothing was granted", () => {
		const contract = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" });
		const text = contract ?? "";

		expect(text).toContain("Work only inside this worktree.");
		expect(text).not.toContain("Linked checkouts (granted)");
		expect(text).not.toContain("kanban workspace checkouts publish");
	});

	it("states that cloning another repository into the worktree is not a workaround", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		// The ad-hoc `tmp/` clone was the symptom this rule exists to stop.
		expect(text).toContain("Do not clone other repositories into this worktree");
		expect(text).toContain("Widening the perimeter is the user's decision");
	});

	it("routes an unlinked project to a handoff", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		expect(text).toContain("This project is not linked to any other project in Kanban.");
		expect(text).toContain("kanban task handoff --project-path <path> --brief-file -");
		// Without a link there is nothing to grant, so the grant command must not be offered.
		expect(text).not.toContain("checkouts grant");
		// The refusal is the point: a thin brief never becomes a task.
		expect(text).toContain("A handoff is not a summary");
		expect(text).toContain("File the follow-up as soon as you know it exists");
	});

	it("names the linked projects and routes them to a grant instead of a handoff", () => {
		const text =
			buildTaskWorktreeContract({
				worktreePath: WORKTREE,
				repoPath: REPO,
				baseRef: "main",
				linkedProjects: [
					{ label: "bts-mcp", projectName: "bts-mcp", granted: false },
					{ label: "scripts", projectName: "scripts", granted: true },
				],
			}) ?? "";

		// The agent must know which projects already belong here, before it asks anything.
		expect(text).toContain("This project is linked to: `bts-mcp` (bts-mcp), `scripts` (scripts) — granted here.");
		expect(text).toContain("do not hand work to it");
		expect(text).toContain("ask the user to grant it for this task");
		expect(text).toContain("kanban workspace checkouts grant <label> --user-approved");
		// Linking and granting never happen on the agent's own initiative.
		expect(text).toContain("kanban workspace links add <project> --user-approved");
		expect(text).toContain("Never create a link or a grant on your own initiative");
		expect(text).not.toContain("This project is not linked to any other project");
	});

	it("names the one command that creates a new project, only on the user's request", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		expect(text).toContain("kanban project create <name>");
		expect(text).toContain("only when the user asks for it");
		// Creation runs inside Kanban; an agent must not improvise the mkdir + git init sequence.
		expect(text).toContain("Never run mkdir or git init for a new project by hand");
		expect(text).toContain("never create one inside an existing repository");
	});

	it("never points at a task command flag that does not exist", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		// `kanban task create --project <path>` was advertised here for a long time and the
		// CLI rejects it, so an agent following the contract hit a parse error instead of
		// filing the follow-up. `--project` only exists as an alias, and only on create/handoff.
		expect(text).not.toContain("task create --project <path>");
		expect(text).toContain("kanban task handoff --project-path <path>");
	});

	it("names granted checkouts as the only extra writable paths", () => {
		const checkoutPath = `${WORKTREE}/.kanban/checkouts/shared-lib`;
		const text =
			buildTaskWorktreeContract({
				worktreePath: WORKTREE,
				repoPath: REPO,
				baseRef: "main",
				linkedCheckouts: [
					{
						label: "shared-lib",
						repoPath: "/Users/dev/projects/shared-lib",
						checkoutPath,
						baseRef: "develop",
					},
				],
			}) ?? "";

		expect(text).toContain("Work only inside this worktree and the granted linked checkouts listed below.");
		expect(text).toContain("Linked checkouts (granted)");
		expect(text).toContain(checkoutPath);
		expect(text).toContain("/Users/dev/projects/shared-lib");
		expect(text).toContain("base develop");
		expect(text).toContain("kanban workspace checkouts publish");
		// Publishing a linked checkout is Kanban's job, never a hand-run push.
		expect(text).toContain("Never run git push in a linked checkout by hand");
	});

	it("never ships a copyable status claim, with or without grants", () => {
		const plain = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";
		const granted =
			buildTaskWorktreeContract({
				worktreePath: WORKTREE,
				repoPath: REPO,
				baseRef: "main",
				linkedCheckouts: [
					{ label: "shared-lib", repoPath: "/repo/shared-lib", checkoutPath: "/wt/shared-lib", baseRef: "main" },
				],
			}) ?? "";

		// Agents parrot whatever example they are given; a claim line must never ship.
		expect(plain).not.toContain("GIT_STATUS: pushed");
		expect(granted).not.toContain("GIT_STATUS: pushed");
	});

	it("names the handoff tool and the permission it needs", () => {
		const text = buildTaskWorktreeContract({ worktreePath: WORKTREE, repoPath: REPO, baseRef: "main" }) ?? "";

		expect(text).toContain("task_handoff");
		expect(text).toContain("kanban task handoff");
		expect(text).toContain("needs the user's explicit go-ahead");
		// A hand-made checkout is named as the non-alternative, so an agent does not improvise one.
		expect(text).toContain(
			"A hand-made clone or checkout of another repository inside this worktree is not the alternative",
		);
		expect(text).toContain("give those links to the user");
	});

	it("states the project's auto-start policy instead of assuming it", () => {
		const on =
			buildTaskWorktreeContract({
				worktreePath: WORKTREE,
				repoPath: REPO,
				baseRef: "main",
				handoffSettings: { autoStart: true, maxTasksPerCall: 6 },
			}) ?? "";
		const off =
			buildTaskWorktreeContract({
				worktreePath: WORKTREE,
				repoPath: REPO,
				baseRef: "main",
				handoffSettings: { autoStart: false, maxTasksPerCall: 4 },
			}) ?? "";

		expect(on).toContain("starts handed-off tasks automatically");
		expect(on).toContain("up to 6 per call");
		expect(off).toContain("does not start handed-off tasks automatically");
		expect(off).not.toContain("starts handed-off tasks automatically");
	});
});
