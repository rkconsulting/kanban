import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	getReconcileWorktreesRootPath,
	getTaskWorktreesRootPath,
	isKanbanWorktreePath,
	isTaskWorktreePath,
	resolveOwningRepositoryPath,
} from "../../../src/workspace/kanban-worktree-roots";
import { createTempDir } from "../../utilities/temp-dir";

describe("kanban worktree roots", () => {
	let tempHome: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;

	beforeEach(() => {
		tempHome = createTempDir("kanban-home-worktree-roots-");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = tempHome.path;
		process.env.USERPROFILE = tempHome.path;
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
		tempHome.cleanup();
	});

	it("derives both roots from the home directory", () => {
		expect(getTaskWorktreesRootPath()).toBe(join(tempHome.path, ".cline", "worktrees"));
		expect(getReconcileWorktreesRootPath()).toBe(join(tempHome.path, ".cline", "kanban", "reconcile-worktrees"));
	});

	it("recognises task worktree paths", () => {
		const rootPath = getTaskWorktreesRootPath();
		expect(isTaskWorktreePath(rootPath)).toBe(true);
		expect(isTaskWorktreePath(join(rootPath, "eba06"))).toBe(true);
		expect(isTaskWorktreePath(join(rootPath, "eba06", "kanban"))).toBe(true);
		// Workspace-relative paths are resolved before they are compared.
		expect(isTaskWorktreePath(join(rootPath, "eba06", "..", "eba06", "kanban"))).toBe(true);
	});

	it("does not match a sibling directory that shares the root prefix", () => {
		expect(isTaskWorktreePath(`${getTaskWorktreesRootPath()}-other/eba06/kanban`)).toBe(false);
		expect(isTaskWorktreePath(join(tempHome.path, ".cline", "kanban"))).toBe(false);
		expect(isTaskWorktreePath(join(tempHome.path, "projects", "kanban"))).toBe(false);
	});

	it("treats the reconcile scratch area as Kanban-owned but not as a task worktree", () => {
		const reconcilePath = join(getReconcileWorktreesRootPath(), "reconcile-1234abcd");
		expect(isKanbanWorktreePath(reconcilePath)).toBe(true);
		expect(isTaskWorktreePath(reconcilePath)).toBe(false);
	});

	it("treats a plain project path as unrelated", () => {
		const projectPath = join(tempHome.path, "projects", "kanban");
		expect(isKanbanWorktreePath(projectPath)).toBe(false);
		expect(isTaskWorktreePath(projectPath)).toBe(false);
	});

	it("returns no owner for a directory that is not a git worktree", async () => {
		const { path: sandboxRoot, cleanup } = createTempDir("kanban-not-a-worktree-");
		try {
			expect(await resolveOwningRepositoryPath(sandboxRoot)).toBeNull();
		} finally {
			cleanup();
		}
	});
});
