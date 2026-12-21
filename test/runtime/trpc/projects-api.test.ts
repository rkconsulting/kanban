import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RuntimeProjectTaskCounts } from "../../../src/core/api-contract";
import { saveNewProjectSettings } from "../../../src/projects/new-project-settings";
import type { TerminalSessionManager } from "../../../src/terminal/session-manager";
import { type CreateProjectsApiDependencies, createProjectsApi } from "../../../src/trpc/projects-api";

// Project creation runs the real folder creation plus the git/registration ladder. The ladder is
// mocked here so the test pins the ordering (guards -> mkdir -> git init) without a real repository.
const initializeGitRepositoryMock = vi.hoisted(() => vi.fn(async () => ({ ok: true, error: null })));
const loadWorkspaceContextMock = vi.hoisted(() =>
	vi.fn(async (repoPath: string) => ({
		repoPath,
		workspaceId: "test-workspace",
		statePath: "/tmp/kanban-test-state",
		git: { currentBranch: "main", defaultBranch: "main", branches: ["main"] },
	})),
);

vi.mock("../../../src/workspace/initialize-repo", () => ({
	initializeGitRepository: initializeGitRepositoryMock,
	ensureInitialCommit: vi.fn(async () => ({ ok: true, error: null })),
}));

vi.mock("../../../src/state/workspace-state", async (importOriginal) => {
	const actual = await importOriginal<Record<string, unknown>>();
	return {
		...actual,
		loadWorkspaceContext: loadWorkspaceContextMock,
	};
});

function createTestCwd(): string {
	const base = join(tmpdir(), `kanban-test-dir-list-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
	mkdirSync(base, { recursive: true });
	return base;
}

function createDefaultDeps(serverCwd: string): CreateProjectsApiDependencies {
	return {
		getActiveWorkspacePath: vi.fn(() => null),
		getActiveWorkspaceId: vi.fn(() => null),
		rememberWorkspace: vi.fn(),
		setActiveWorkspace: vi.fn(async () => {}),
		clearActiveWorkspace: vi.fn(),
		resolveProjectInputPath: vi.fn((inputPath: string, cwd: string) => resolve(cwd, inputPath)),
		assertPathIsDirectory: vi.fn(async () => {}),
		hasGitRepository: vi.fn(() => false),
		summarizeProjectTaskCounts: vi.fn(
			async (): Promise<RuntimeProjectTaskCounts> => ({
				backlog: 0,
				in_progress: 0,
				review: 0,
				trash: 0,
			}),
		),
		createProjectSummary: vi.fn(() => ({
			id: "test",
			path: "/test",
			name: "test",
			taskCounts: { backlog: 0, in_progress: 0, review: 0, trash: 0 },
			runningTaskCount: 0,
		})),
		broadcastRuntimeProjectsUpdated: vi.fn(),
		getTerminalManagerForWorkspace: vi.fn(() => null),
		disposeWorkspace: vi.fn(() => ({
			terminalManager: null as TerminalSessionManager | null,
			workspacePath: null as string | null,
		})),
		collectProjectWorktreeTaskIdsForRemoval: vi.fn(() => new Set<string>()),
		warn: vi.fn(),
		buildProjectsPayload: vi.fn(async () => ({ currentProjectId: null, projects: [] })),
		pickDirectoryPathFromSystemDialog: vi.fn(() => null),
		serverCwd,
	};
}

describe("listDirectoryContents", () => {
	let testCwd: string;
	let filesystemRoot: string;

	beforeEach(() => {
		testCwd = createTestCwd();
		filesystemRoot = resolve(testCwd, "/");
	});

	afterEach(() => {
		rmSync(testCwd, { recursive: true, force: true });
	});

	it("returns filesystem root when path is empty", async () => {
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, {});
		expect(result.ok).toBe(true);
		expect(result.currentPath).toBe(filesystemRoot);
		expect(result.parentPath).toBeNull();
		expect(result.rootPath).toBe(filesystemRoot);
	});

	it("returns filesystem root when path is undefined (no path key)", async () => {
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: undefined });
		expect(result.ok).toBe(true);
		expect(result.currentPath).toBe(filesystemRoot);
		expect(result.rootPath).toBe(filesystemRoot);
	});

	it("returns contents for a valid absolute path", async () => {
		const subdir = join(testCwd, "sub");
		mkdirSync(subdir);
		mkdirSync(join(subdir, "child-a"));
		mkdirSync(join(subdir, "child-b"));
		writeFileSync(join(subdir, "file.txt"), "content");
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: subdir });
		expect(result.ok).toBe(true);
		expect(result.currentPath).toBe(subdir);
		expect(result.parentPath).toBe(testCwd);
		expect(result.entries).toHaveLength(2);
		expect(result.entries.map((e) => e.name)).toEqual(["child-a", "child-b"]);
	});

	it("allows browsing paths outside the launch directory", async () => {
		const siblingDir = join(dirname(testCwd), `kanban-sibling-${Date.now()}`);
		mkdirSync(siblingDir, { recursive: true });
		mkdirSync(join(siblingDir, "inside"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: siblingDir });
		expect(result.ok).toBe(true);
		expect(result.currentPath).toBe(siblingDir);
		expect(result.entries.map((e) => e.name)).toContain("inside");
		rmSync(siblingDir, { recursive: true, force: true });
	});

	it("returns subdirectory contents for another valid absolute path", async () => {
		const subdir = join(testCwd, "abs-sub");
		mkdirSync(subdir);
		mkdirSync(join(subdir, "inside"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: subdir });
		expect(result.ok).toBe(true);
		expect(result.currentPath).toBe(subdir);
		expect(result.entries).toHaveLength(1);
		expect(result.entries[0]?.name).toBe("inside");
	});

	it("detects git repositories via .git directory", async () => {
		mkdirSync(join(testCwd, "my-repo", ".git"), { recursive: true });
		mkdirSync(join(testCwd, "not-a-repo"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: testCwd });
		expect(result.ok).toBe(true);
		const repoEntry = result.entries.find((e) => e.name === "my-repo");
		const nonRepoEntry = result.entries.find((e) => e.name === "not-a-repo");
		expect(repoEntry?.isGitRepository).toBe(true);
		expect(nonRepoEntry?.isGitRepository).toBe(false);
	});

	it("excludes hidden directories (starting with .)", async () => {
		mkdirSync(join(testCwd, ".hidden"));
		mkdirSync(join(testCwd, "visible"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: testCwd });
		expect(result.ok).toBe(true);
		expect(result.entries).toHaveLength(1);
		expect(result.entries[0]?.name).toBe("visible");
	});

	it("sorts entries alphabetically", async () => {
		mkdirSync(join(testCwd, "zebra"));
		mkdirSync(join(testCwd, "apple"));
		mkdirSync(join(testCwd, "mango"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: testCwd });
		expect(result.ok).toBe(true);
		expect(result.entries.map((e) => e.name)).toEqual(["apple", "mango", "zebra"]);
	});

	it("returns empty entries for a directory with no subdirectories", async () => {
		writeFileSync(join(testCwd, "file1.txt"), "data");
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: testCwd });
		expect(result.ok).toBe(true);
		expect(result.entries).toEqual([]);
	});

	it("allows absolute paths within the filesystem root", async () => {
		const subdir = join(testCwd, "abs-allowed");
		mkdirSync(subdir);
		mkdirSync(join(subdir, "nested"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: subdir });
		expect(result.ok).toBe(true);
		expect(result.currentPath).toBe(subdir);
		expect(result.entries).toHaveLength(1);
		expect(result.entries[0]?.name).toBe("nested");
	});

	it("allows absolute path equal to rootPath", async () => {
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: filesystemRoot });
		expect(result.ok).toBe(true);
		expect(result.currentPath).toBe(filesystemRoot);
	});

	it("keeps traversal bounded at filesystem root", async () => {
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, {
			path: "../../../../../../../../..",
		});
		expect(result.ok).toBe(true);
		expect(result.currentPath).toBe(filesystemRoot);
	});

	it("parentPath is null when at filesystem root", async () => {
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, {});
		expect(result.ok).toBe(true);
		expect(result.parentPath).toBeNull();
	});

	it("parentPath points to launch directory when one level deep under it", async () => {
		mkdirSync(join(testCwd, "level1"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: join(testCwd, "level1") });
		expect(result.ok).toBe(true);
		expect(result.parentPath).toBe(testCwd);
	});

	it("parentPath correctly chains when deeply nested", async () => {
		mkdirSync(join(testCwd, "a", "b", "c"), { recursive: true });
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: join(testCwd, "a", "b", "c") });
		expect(result.ok).toBe(true);
		expect(result.parentPath).toBe(join(testCwd, "a", "b"));
	});

	// ── Error handling ──────────────────────────────────────

	it("returns error for non-existent directory", async () => {
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: join(testCwd, "does-not-exist") });
		expect(result.ok).toBe(false);
		expect(result.error).toBe("Directory not found.");
		expect(result.entries).toEqual([]);
	});

	it("returns error when path points to a file", async () => {
		writeFileSync(join(testCwd, "a-file.txt"), "hello");
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: join(testCwd, "a-file.txt") });
		expect(result.ok).toBe(false);
		expect(result.error).toBe("The specified path is not a directory.");
	});

	// ── Schema validation ───────────────────────────────────

	it("success response validates against the schema", async () => {
		const { runtimeDirectoryListResponseSchema } = await import("../../../src/core/api-contract");
		mkdirSync(join(testCwd, "valid-dir"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: testCwd });
		expect(runtimeDirectoryListResponseSchema.safeParse(result).success).toBe(true);
	});

	it("error response validates against the schema", async () => {
		const { runtimeDirectoryListResponseSchema } = await import("../../../src/core/api-contract");
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: join(testCwd, "does-not-exist") });
		expect(runtimeDirectoryListResponseSchema.safeParse(result).success).toBe(true);
	});

	// ── Misc ────────────────────────────────────────────────

	it("includes rootPath in every response", async () => {
		mkdirSync(join(testCwd, "sub"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		expect((await api.listDirectoryContents(null, {})).rootPath).toBe(filesystemRoot);
		expect((await api.listDirectoryContents(null, { path: testCwd })).rootPath).toBe(filesystemRoot);
		expect((await api.listDirectoryContents(null, { path: join(testCwd, "sub") })).rootPath).toBe(filesystemRoot);
	});

	it("entry paths are absolute", async () => {
		mkdirSync(join(testCwd, "my-project"));
		const api = createProjectsApi(createDefaultDeps(testCwd));
		const result = await api.listDirectoryContents(null, { path: testCwd });
		expect(result.ok).toBe(true);
		expect(result.entries[0]?.path).toBe(join(testCwd, "my-project"));
	});
});

describe("addProject", () => {
	let testCwd: string;

	beforeEach(() => {
		testCwd = createTestCwd();
	});

	afterEach(() => {
		rmSync(testCwd, { recursive: true, force: true });
	});

	it("backward compat: accepts a path-only request", async () => {
		const deps = createDefaultDeps(testCwd);
		(deps.hasGitRepository as ReturnType<typeof vi.fn>).mockReturnValue(true);
		const api = createProjectsApi(deps);
		const result = await api.addProject(null, { path: testCwd });
		// The existing flow runs; we're verifying it doesn't throw on path-only input.
		// Since loadWorkspaceContext is a real call that needs a git repo, the catch
		// block will handle it. The important thing is no schema-level crash.
		expect(typeof result.ok).toBe("boolean");
	});

	it("rejects a path inside a Kanban worktree instead of registering a phantom project", async () => {
		const previousHome = process.env.HOME;
		const previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = testCwd;
		process.env.USERPROFILE = testCwd;
		try {
			const worktreePath = join(testCwd, ".cline", "worktrees", "task-1", "kanban");
			mkdirSync(worktreePath, { recursive: true });
			const deps = createDefaultDeps(testCwd);
			const api = createProjectsApi(deps);
			const result = await api.addProject(null, { path: worktreePath });
			expect(result.ok).toBe(false);
			expect(result.error).toMatch(/Kanban worktree|Kanban-owned worktree/);
			// The guard runs before anything would touch git or the filesystem contract.
			expect(deps.assertPathIsDirectory).not.toHaveBeenCalled();
			expect(deps.hasGitRepository).not.toHaveBeenCalled();
		} finally {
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
		}
	});

	it("rejects request with neither path nor gitUrl", async () => {
		const deps = createDefaultDeps(testCwd);
		const api = createProjectsApi(deps);
		await expect(api.addProject(null, {})).rejects.toThrow();
	});

	it("resolves clone destination relative to serverCwd, not the active project", async () => {
		const activeProjectPath = join(testCwd, "active-project");
		mkdirSync(activeProjectPath);
		const deps = createDefaultDeps(testCwd);
		(deps.getActiveWorkspacePath as ReturnType<typeof vi.fn>).mockReturnValue(activeProjectPath);
		const api = createProjectsApi(deps);
		// The clone itself will fail (no real git server), but we can verify
		// that resolveProjectInputPath was called with serverCwd as the base.
		await api.addProject(null, { gitUrl: "https://example.com/repo.git", path: "my-new-proj" });
		const resolveSpy = deps.resolveProjectInputPath as ReturnType<typeof vi.fn>;
		expect(resolveSpy).toHaveBeenCalledWith("my-new-proj", testCwd);
		// Crucially, it must NOT have been called with the active project path:
		expect(resolveSpy).not.toHaveBeenCalledWith("my-new-proj", activeProjectPath);
	});
});

describe("addProject with createIfMissing", () => {
	let tempHome: string;
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;
	let previousSettingsPath: string | undefined;

	beforeEach(() => {
		tempHome = createTestCwd();
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		previousSettingsPath = process.env.KANBAN_NEW_PROJECTS_SETTINGS_PATH;
		process.env.HOME = tempHome;
		process.env.USERPROFILE = tempHome;
		process.env.KANBAN_NEW_PROJECTS_SETTINGS_PATH = join(tempHome, "new-projects.json");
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
		if (previousSettingsPath === undefined) {
			delete process.env.KANBAN_NEW_PROJECTS_SETTINGS_PATH;
		} else {
			process.env.KANBAN_NEW_PROJECTS_SETTINGS_PATH = previousSettingsPath;
		}
		initializeGitRepositoryMock.mockClear();
		rmSync(tempHome, { recursive: true, force: true });
	});

	it("creates the folder before initializing git and registering it", async () => {
		const projectsRoot = join(tempHome, "projects");
		await saveNewProjectSettings({ root: projectsRoot });
		const api = createProjectsApi(createDefaultDeps(tempHome));
		const target = join(projectsRoot, "casabot-foo");

		const result = await api.addProject(null, { path: target, initializeGit: true, createIfMissing: true });

		expect(result.ok).toBe(true);
		expect(existsSync(target)).toBe(true);
		expect(initializeGitRepositoryMock).toHaveBeenCalledWith(target);
	});

	it("refuses a path outside the configured location without creating it", async () => {
		await saveNewProjectSettings({ root: join(tempHome, "projects") });
		const api = createProjectsApi(createDefaultDeps(tempHome));
		const target = join(tempHome, "outside", "casabot-foo");

		const result = await api.addProject(null, { path: target, initializeGit: true, createIfMissing: true });

		expect(result.ok).toBe(false);
		expect(result.error).toContain("New projects must be created under");
		expect(existsSync(target)).toBe(false);
	});

	it("leaves the dashboard add flow untouched: no flag, no creation", async () => {
		const api = createProjectsApi(createDefaultDeps(tempHome));
		const target = join(tempHome, "existing-folder");

		await api.addProject(null, { path: target, initializeGit: true });

		expect(existsSync(target)).toBe(false);
	});
});
