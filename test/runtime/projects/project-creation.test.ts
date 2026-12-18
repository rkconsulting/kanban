import { existsSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	ensureProjectDirectory,
	resolveProjectCreateTarget,
	validateProjectCreatePath,
} from "../../../src/projects/project-creation";
import { createTempDir } from "../../utilities/temp-dir";

describe("project creation guards", () => {
	let temp: { path: string; cleanup: () => void };
	let previousHome: string | undefined;
	let previousUserProfile: string | undefined;

	beforeEach(() => {
		temp = createTempDir("kanban-project-creation-");
		previousHome = process.env.HOME;
		previousUserProfile = process.env.USERPROFILE;
		process.env.HOME = temp.path;
		process.env.USERPROFILE = temp.path;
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
		temp.cleanup();
	});

	it("resolves a bare name under the configured new-projects location", () => {
		const root = join(temp.path, "projects");
		const result = resolveProjectCreateTarget({ argument: "casabot-foo", cwd: temp.path, root });
		expect(result).toEqual({ ok: true, path: join(root, "casabot-foo") });
	});

	it("refuses a bare name when no location is configured", () => {
		const result = resolveProjectCreateTarget({ argument: "casabot-foo", cwd: temp.path, root: null });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("No new-projects location is configured");
		}
	});

	it("refuses an absolute path outside the configured location", () => {
		const root = join(temp.path, "projects");
		const result = resolveProjectCreateTarget({
			argument: join(temp.path, "elsewhere", "casabot-foo"),
			cwd: temp.path,
			root,
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("New projects must be created under");
			expect(result.error).toContain(root);
		}
	});

	it("refuses the new-projects location itself", () => {
		const root = join(temp.path, "projects");
		const result = resolveProjectCreateTarget({ argument: root, cwd: temp.path, root });
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("not a project folder");
		}
	});

	it("expands a ~/ path", () => {
		const root = join(temp.path, "projects");
		const result = resolveProjectCreateTarget({ argument: "~/projects/casabot-foo", cwd: "/", root });
		expect(result).toEqual({ ok: true, path: join(root, "casabot-foo") });
	});

	it("refuses a folder inside an existing project", () => {
		const root = join(temp.path, "projects");
		const registered = join(root, "existing");
		const result = resolveProjectCreateTarget({
			argument: join(registered, "nested"),
			cwd: temp.path,
			root,
			registeredProjectPaths: [registered],
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("inside the existing project");
			expect(result.error).toContain(registered);
		}
	});

	it("allows re-registering a project path that is already registered", () => {
		const root = join(temp.path, "projects");
		const registered = join(root, "existing");
		const result = resolveProjectCreateTarget({
			argument: registered,
			cwd: temp.path,
			root,
			registeredProjectPaths: [registered],
		});
		expect(result).toEqual({ ok: true, path: registered });
	});

	it("refuses the home directory and the filesystem root", () => {
		expect(validateProjectCreatePath({ targetPath: temp.path, root: null }).ok).toBe(false);
		expect(validateProjectCreatePath({ targetPath: "/", root: null }).ok).toBe(false);
	});

	it("refuses Kanban's own state directory", () => {
		const result = validateProjectCreatePath({
			targetPath: join(temp.path, ".cline", "kanban", "scratch", "casabot-foo"),
			root: null,
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("Kanban's own state directory");
		}
	});

	it("refuses a path inside a Kanban worktree", () => {
		const result = validateProjectCreatePath({
			targetPath: join(temp.path, ".cline", "worktrees", "task-1", "kanban"),
			root: null,
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("Kanban worktree");
		}
	});

	it("refuses a name that is not a valid project name", () => {
		const result = resolveProjectCreateTarget({
			argument: "my project",
			cwd: temp.path,
			root: join(temp.path, "projects"),
		});
		expect(result.ok).toBe(false);
		if (!result.ok) {
			expect(result.error).toContain("not a valid project name");
		}
	});

	it("creates the folder and any missing parent", async () => {
		const target = join(temp.path, "a", "b", "casabot-foo");
		await ensureProjectDirectory(target);
		expect(existsSync(target)).toBe(true);
	});
});
