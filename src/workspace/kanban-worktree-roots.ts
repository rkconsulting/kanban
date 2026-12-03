// Kanban owns two worktree areas outside the repositories it manages:
//
//   ~/.cline/worktrees/<taskId>/<repo>        disposable per-task checkouts
//   ~/.cline/kanban/reconcile-worktrees/<id>  scratch rebase worktrees
//
// Neither is ever a project. They are rebuilt on demand, deleted on task
// completion/shutdown, and an agent works inside one for the whole turn. A CLI
// command run from that cwd must therefore resolve to the repository that owns
// the worktree — otherwise `kanban task …` / `kanban memory …` mint a phantom
// project entry that reappears every time the worktree is recreated.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

import { listGitWorktrees } from "./git-utils";
import { isPathWithinRoot } from "./path-sandbox";

const TASK_WORKTREES_SUFFIX = [".cline", "worktrees"] as const;
const RECONCILE_WORKTREES_SUFFIX = [".cline", "kanban", "reconcile-worktrees"] as const;

export function getTaskWorktreesRootPath(): string {
	return join(homedir(), ...TASK_WORKTREES_SUFFIX);
}

export function getReconcileWorktreesRootPath(): string {
	return join(homedir(), ...RECONCILE_WORKTREES_SUFFIX);
}

/*
	Git reports the physical path of a checkout (`getcwd()` resolves symlinks),
	while `homedir()` returns the literal `$HOME`, so on a machine whose home is a
	symlink the two never match. Every root is therefore compared both literally
	and resolved — and the home itself is resolved rather than the worktree root,
	which may not exist yet on the first call. The answer only depends on
	`homedir()`, which the tests swap per case, so it is cached per home directory
	instead of realpathing on every project entry of every broadcast.
*/
interface KanbanWorktreeRoots {
	taskWorktrees: string[];
	all: string[];
}

const kanbanWorktreeRootsCache = new Map<string, KanbanWorktreeRoots>();

function toRootVariants(suffix: readonly string[]): string[] {
	const home = homedir();
	const homes = [home];
	try {
		const resolvedHome = realpathSync(home);
		if (resolvedHome !== home) {
			homes.push(resolvedHome);
		}
	} catch {
		// No usable realpath: the literal home is the only form that can match.
	}
	return homes.map((homePath) => join(homePath, ...suffix));
}

function getKanbanWorktreeRoots(): KanbanWorktreeRoots {
	const home = homedir();
	const cached = kanbanWorktreeRootsCache.get(home);
	if (cached) {
		return cached;
	}
	const taskWorktrees = toRootVariants(TASK_WORKTREES_SUFFIX);
	const reconcileWorktrees = toRootVariants(RECONCILE_WORKTREES_SUFFIX);
	const roots: KanbanWorktreeRoots = {
		taskWorktrees,
		all: [...taskWorktrees, ...reconcileWorktrees],
	};
	kanbanWorktreeRootsCache.set(home, roots);
	return roots;
}

function isPathInsideRoot(rootPath: string, candidatePath: string): boolean {
	if (process.platform !== "win32") {
		return isPathWithinRoot(rootPath, candidatePath);
	}
	return isPathWithinRoot(rootPath.toLowerCase(), candidatePath.toLowerCase());
}

function isPathInsideAnyRoot(rootPaths: string[], candidatePath: string): boolean {
	return rootPaths.some((rootPath) => isPathInsideRoot(rootPath, candidatePath));
}

export function isTaskWorktreePath(candidatePath: string): boolean {
	return isPathInsideAnyRoot(getKanbanWorktreeRoots().taskWorktrees, candidatePath);
}

export function isKanbanWorktreePath(candidatePath: string): boolean {
	return isPathInsideAnyRoot(getKanbanWorktreeRoots().all, candidatePath);
}

/**
 * Resolve the repository a Kanban-owned worktree belongs to.
 *
 * `git worktree list` reports the main working tree first, so the first non-bare
 * entry is the checkout the user actually works in. Returns `null` when the
 * directory is not a usable git worktree (deleted, corrupted, or git is missing).
 */
export async function resolveOwningRepositoryPath(worktreePath: string): Promise<string | null> {
	const entries = await listGitWorktrees(worktreePath);
	const mainEntry = entries.find((entry) => !entry.isBare);
	if (!mainEntry || !mainEntry.path) {
		return null;
	}
	if (resolve(mainEntry.path) === resolve(worktreePath)) {
		return null;
	}
	return mainEntry.path;
}
