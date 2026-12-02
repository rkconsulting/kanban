// System-prompt block that tells a task agent where it is and how to publish
// work. It is appended once at session start so the rules survive every turn,
// including turns where the user never mentions git.
//
// The rule that matters most: the base ref is checked out somewhere else on
// purpose, so `git checkout <base ref>` inside the worktree fails. Without that
// warning the agent reads the failure as "the branch lives elsewhere" and walks
// out of its sandbox - see IMPLEMENT.md for the incident that motivated this.

export interface TaskWorktreeContractInput {
	/** The task worktree this session runs in (the agent's cwd). */
	worktreePath: string;
	/** Canonical main repo root, i.e. where the base ref is normally checked out. */
	repoPath?: string | null;
	/** Branch this worktree was created from. */
	baseRef: string;
}

function resolveBaseRefCheckoutHint(repoPath?: string | null): string {
	const trimmed = repoPath?.trim();
	if (trimmed) {
		return `${trimmed}`;
	}
	return "the user's main checkout (resolve it with `git worktree list --porcelain` when you need to read it, never to write)";
}

export function buildTaskWorktreeContract(input: TaskWorktreeContractInput): string | null {
	const worktreePath = input.worktreePath.trim();
	const baseRef = input.baseRef.trim();
	if (!worktreePath || !baseRef) {
		return null;
	}

	return [
		"## Kanban task worktree",
		"",
		`You are running inside a Kanban task worktree: ${worktreePath}`,
		`This checkout is a git worktree on a DETACHED HEAD created from ${baseRef}.`,
		"",
		`- Work only inside this directory. Do not read or write files outside it, and never run git commands in another checkout. The only exception is a path Kanban names explicitly, such as the project memory file.`,
		`- Never run git checkout, git switch, git reset, git stash or git clean in this worktree: moving this checkout's HEAD rewinds its files and destroys in-progress work.`,
		`- ${baseRef} is checked out by the user at ${resolveBaseRefCheckoutHint(input.repoPath)}. Running \`git checkout ${baseRef}\` here therefore fails by design. Never work around that by changing directory or by moving the task elsewhere.`,
		"- Every other directory under ~/.cline/worktrees/ belongs to another task. Never read, write or run git in one of them.",
		"- To publish work, commit in this worktree and push that commit to the branch it was created from:",
		"  git fetch origin",
		`  git push origin HEAD:refs/heads/${baseRef}`,
		"  If the push is rejected as non-fast-forward, land the commit from a temporary scratch checkout rather than re-pointing this worktree; the commit action describes that procedure.",
		"  Kanban fast-forwards the user's local checkout afterwards, so do not update it yourself.",
		"- If a step seems to require touching a directory outside this worktree, stop and report it instead. That is a Kanban bug, not a task step.",
	].join("\n");
}
