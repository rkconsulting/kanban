import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { getProjectMemoryConfigPath } from "../../../src/memory/project-memory-paths";
import { loadProjectMemoryOverrides, saveProjectMemoryOverrides } from "../../../src/memory/project-memory-store";
import {
	LINKED_PROJECTS_CONFIG_KEY,
	loadLinkedProjectDeclarations,
	MAX_LINKED_PROJECTS,
	normalizeLinkedProjectDeclarations,
	saveLinkedProjectDeclarations,
} from "../../../src/workspace/linked-checkout-declarations";
import { createTempDir } from "../../utilities/temp-dir";

function createRepo(label: string): { path: string; cleanup: () => void } {
	const { path, cleanup } = createTempDir(`kanban-linked-decl-${label}-`);
	return { path, cleanup };
}

describe("linked-checkout-declarations", () => {
	it("resolves declared paths against the declaring repo", () => {
		const repo = createRepo("base");
		try {
			const declarations = normalizeLinkedProjectDeclarations(
				[
					{ label: "Shared Lib", path: "../shared-lib" },
					{ label: "abs", path: "/opt/abs-repo" },
				],
				repo.path,
			);

			expect(declarations).toEqual([
				{ label: "shared-lib", repoPath: resolve(repo.path, "../shared-lib"), baseRef: "" },
				{ label: "abs", repoPath: "/opt/abs-repo", baseRef: "" },
			]);
		} finally {
			repo.cleanup();
		}
	});

	it("drops entries it cannot trust", () => {
		const repo = createRepo("untrusted");
		try {
			const declarations = normalizeLinkedProjectDeclarations(
				[
					null,
					"nope",
					{ label: "", path: "../x" },
					{ label: "self", path: "." },
					{ label: "dup", path: "../dup" },
					{ label: "dup", path: "../dup-again" },
					{ label: "same-path", path: "../dup-again" },
					{ label: "unused", path: "../dup" },
				],
				repo.path,
			);

			// `dup` is kept; the repeated label is dropped, and so is the repeated repo path.
			expect(declarations.map((entry) => entry.label)).toEqual(["dup", "same-path"]);
		} finally {
			repo.cleanup();
		}
	});

	it("refuses a path inside a Kanban worktree", () => {
		const home = createTempDir("kanban-linked-decl-home-");
		const previousHome = process.env.HOME;
		const previousProfile = process.env.USERPROFILE;
		process.env.HOME = home.path;
		process.env.USERPROFILE = home.path;
		try {
			const repo = join(home.path, "projects", "repo");
			mkdirSync(repo, { recursive: true });
			const declarations = normalizeLinkedProjectDeclarations(
				[{ label: "wt", path: join(home.path, ".cline", "worktrees", "abc", "repo") }],
				repo,
			);
			expect(declarations).toEqual([]);
		} finally {
			if (previousHome === undefined) {
				delete process.env.HOME;
			} else {
				process.env.HOME = previousHome;
			}
			if (previousProfile === undefined) {
				delete process.env.USERPROFILE;
			} else {
				process.env.USERPROFILE = previousProfile;
			}
			home.cleanup();
		}
	});

	it("caps how many projects a repo can declare", () => {
		const repo = createRepo("cap");
		try {
			const raw = Array.from({ length: MAX_LINKED_PROJECTS + 3 }, (_, index) => ({
				label: `repo-${index}`,
				path: `../repo-${index}`,
			}));
			expect(normalizeLinkedProjectDeclarations(raw, repo.path)).toHaveLength(MAX_LINKED_PROJECTS);
		} finally {
			repo.cleanup();
		}
	});

	it("round-trips declarations through .kanban/config.json", async () => {
		const repo = createRepo("roundtrip");
		try {
			await saveLinkedProjectDeclarations(repo.path, [{ label: "shared-lib", path: "../shared-lib" }]);

			const declarations = await loadLinkedProjectDeclarations(repo.path);
			expect(declarations).toEqual([
				{ label: "shared-lib", repoPath: resolve(repo.path, "../shared-lib"), baseRef: "" },
			]);
			// Relative paths stay relative so the committed config is machine-independent.
			expect(readFileSync(getProjectMemoryConfigPath(repo.path), "utf8")).toContain("../shared-lib");
		} finally {
			repo.cleanup();
		}
	});

	it("keeps memory overrides and linked projects in the same config file", async () => {
		const repo = createRepo("shared-file");
		try {
			await saveProjectMemoryOverrides(repo.path, { enabled: true, maxBytes: 4096 });
			await saveLinkedProjectDeclarations(repo.path, [{ label: "shared-lib", path: "../shared-lib" }]);

			// Neither writer may clobber the other's keys.
			await expect(loadProjectMemoryOverrides(repo.path)).resolves.toEqual({ enabled: true, maxBytes: 4096 });
			await expect(loadLinkedProjectDeclarations(repo.path)).resolves.toHaveLength(1);

			const raw = JSON.parse(readFileSync(getProjectMemoryConfigPath(repo.path), "utf8")) as Record<string, unknown>;
			expect(raw.enabled).toBe(true);
			expect(raw[LINKED_PROJECTS_CONFIG_KEY]).toHaveLength(1);

			// Saving memory without a key removes it rather than leaving a stale value.
			await saveProjectMemoryOverrides(repo.path, { enabled: false });
			const after = JSON.parse(readFileSync(getProjectMemoryConfigPath(repo.path), "utf8")) as Record<
				string,
				unknown
			>;
			expect(after.maxBytes).toBeUndefined();
			expect(after[LINKED_PROJECTS_CONFIG_KEY]).toHaveLength(1);
		} finally {
			repo.cleanup();
		}
	});

	it("treats a malformed config as no declarations", async () => {
		const repo = createRepo("malformed");
		try {
			mkdirSync(join(repo.path, ".kanban"), { recursive: true });
			writeFileSync(getProjectMemoryConfigPath(repo.path), "{not json", "utf8");
			await expect(loadLinkedProjectDeclarations(repo.path)).resolves.toEqual([]);
		} finally {
			repo.cleanup();
		}
	});
});
