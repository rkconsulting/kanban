// Skill paths and names. The membership assertion is the guard that matters: Kanban writes to two
// fixed directories, and both of them must be directories the agent runtime actually scans.
import { join } from "node:path";
import { resolveSkillsConfigSearchPaths } from "@clinebot/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
	classifySkillPath,
	normalizeSkillSlug,
	resolveSkillRoots,
	skillFilePath,
	validateSkillSlug,
} from "../../../src/skills/skill-paths";
import { createTempDir } from "../../utilities/temp-dir";

describe("skill paths", () => {
	let previousClineDir: string | undefined;
	let clineDir: { path: string; cleanup: () => void };
	let repoDir: { path: string; cleanup: () => void };

	beforeEach(() => {
		clineDir = createTempDir();
		repoDir = createTempDir();
		previousClineDir = process.env.CLINE_DIR;
		process.env.CLINE_DIR = clineDir.path;
	});

	afterEach(() => {
		if (previousClineDir === undefined) {
			delete process.env.CLINE_DIR;
		} else {
			process.env.CLINE_DIR = previousClineDir;
		}
		clineDir.cleanup();
		repoDir.cleanup();
	});

	it("derives both writable roots from the runtime's own search list", () => {
		const searchPaths = resolveSkillsConfigSearchPaths(repoDir.path);
		const roots = resolveSkillRoots({ repoPath: repoDir.path, searchPaths });
		expect(roots).not.toBeNull();
		if (!roots) {
			return;
		}
		// The guard: if an SDK upgrade moves either directory, this fails instead of quietly
		// writing skills the agent can never load.
		expect(searchPaths).toContain(roots.project);
		expect(searchPaths).toContain(roots.global);
		expect(roots.project).toBe(join(repoDir.path, ".clinerules", "skills"));
		expect(roots.global).toBe(join(clineDir.path, "skills"));
	});

	it("classifies a skill file by the root that owns it", () => {
		const roots = resolveSkillRoots({
			repoPath: repoDir.path,
			searchPaths: resolveSkillsConfigSearchPaths(repoDir.path),
		});
		if (!roots) {
			throw new Error("expected roots");
		}
		expect(classifySkillPath(skillFilePath(roots.project, "a"), roots)).toBe("project");
		expect(classifySkillPath(skillFilePath(roots.global, "a"), roots)).toBe("global");
		expect(classifySkillPath(join(repoDir.path, ".agents", "skills", "a", "SKILL.md"), roots)).toBe("other");
	});

	it("normalizes a human name into a valid slug", () => {
		expect(normalizeSkillSlug("  Weekly Time Report! ")).toBe("weekly-time-report");
		expect(normalizeSkillSlug("--already--slugged--")).toBe("already-slugged");
		expect(normalizeSkillSlug("a".repeat(80))).toHaveLength(64);
	});

	it("rejects names the Agent Skills format forbids", () => {
		expect(validateSkillSlug("ok-name")).toBeNull();
		expect(validateSkillSlug("")).toContain("needs a name");
		expect(validateSkillSlug("-lead")).toContain("start or end");
		expect(validateSkillSlug("trail-")).toContain("start or end");
		expect(validateSkillSlug("double--dash")).toContain("two hyphens");
		expect(validateSkillSlug("UPPER")).toContain("lowercase");
		expect(validateSkillSlug("a".repeat(65))).toContain("64 characters");
	});
});
