// The skill store: what Kanban may write, where the agent runtime will find it, and what a
// promotion puts into a repository. The roots are derived from the SDK's own search list, so the
// misconfiguration these tests guard against is an SDK upgrade that silently moves them.
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promoteSkillIntoProject } from "../../../src/cline-sdk/cline-skill-promotion";
import {
	findWorkspaceSkill,
	listWorkspaceSkills,
	removeWorkspaceSkill,
	writeWorkspaceSkill,
} from "../../../src/cline-sdk/cline-skills";
import { SKILL_FILE_NAME } from "../../../src/skills/skill-paths";
import { SKILLS_DOC_BLOCK_START } from "../../../src/skills/skills-doc-index";
import { createTempDir } from "../../utilities/temp-dir";

interface TempDir {
	path: string;
	cleanup: () => void;
}

async function writeSkillFile(directory: string, slug: string, body: string): Promise<void> {
	await mkdir(join(directory, slug), { recursive: true });
	await writeFile(join(directory, slug, SKILL_FILE_NAME), body, "utf8");
}

function skillMarkdown(name: string, description: string, instructions: string): string {
	return `---\nname: ${JSON.stringify(name)}\ndescription: ${JSON.stringify(description)}\n---\n\n${instructions}\n`;
}

describe("skill store", () => {
	let previousClineDir: string | undefined;
	let repo: TempDir;
	let cline: TempDir;

	beforeEach(() => {
		repo = createTempDir();
		cline = createTempDir();
		previousClineDir = process.env.CLINE_DIR;
		// The SDK resolves its global skills directory from CLINE_DIR, so a test can own it.
		process.env.CLINE_DIR = cline.path;
	});

	afterEach(() => {
		if (previousClineDir === undefined) {
			delete process.env.CLINE_DIR;
		} else {
			process.env.CLINE_DIR = previousClineDir;
		}
		repo.cleanup();
		cline.cleanup();
	});

	it("writes a global skill into the Cline skills directory and lists it", async () => {
		const result = await writeWorkspaceSkill({
			repoPath: repo.path,
			scope: "global",
			name: "Weekly report",
			description: "Summarise git activity into a time report.",
			instructions: "# Steps\n1. Read the commits.",
		});

		expect(result.ok).toBe(true);
		if (!result.ok) {
			return;
		}
		expect(result.status).toBe("created");
		expect(result.skill.slug).toBe("weekly-report");
		expect(result.skill.scope).toBe("global");
		expect(result.skill.editable).toBe(true);
		expect(result.skill.path).toBe(join(cline.path, "skills", "weekly-report", SKILL_FILE_NAME));

		const listed = await listWorkspaceSkills(repo.path);
		expect(listed.map((skill) => skill.id)).toContain("weekly-report");
	});

	it("lets a project skill shadow a global one with the same slug", async () => {
		await writeSkillFile(
			join(cline.path, "skills"),
			"deploy-check",
			skillMarkdown("deploy-check", "global one", "GLOBAL"),
		);
		await writeSkillFile(
			join(repo.path, ".clinerules", "skills"),
			"deploy-check",
			skillMarkdown("deploy-check", "project one", "PROJECT"),
		);

		const found = await findWorkspaceSkill(repo.path, { slug: "deploy-check" });
		expect(found?.scope).toBe("project");
		expect(found?.instructions).toBe("PROJECT");
	});

	it("refuses to replace a different skill without overwrite, and updates it with", async () => {
		await writeWorkspaceSkill({
			repoPath: repo.path,
			scope: "global",
			name: "notes",
			description: "first",
			instructions: "one",
		});
		const refused = await writeWorkspaceSkill({
			repoPath: repo.path,
			scope: "global",
			name: "notes",
			description: "second",
			instructions: "two",
		});
		expect(refused.ok).toBe(false);
		if (!refused.ok) {
			expect(refused.error).toContain("already exists");
		}

		const updated = await writeWorkspaceSkill({
			repoPath: repo.path,
			scope: "global",
			name: "notes",
			description: "second",
			instructions: "two",
			overwrite: true,
		});
		expect(updated.ok).toBe(true);
		if (updated.ok) {
			expect(updated.status).toBe("updated");
			expect(updated.skill.description).toBe("second");
		}
	});

	it("moves the directory when a skill is renamed", async () => {
		await writeWorkspaceSkill({
			repoPath: repo.path,
			scope: "project",
			name: "old-name",
			description: "d",
			instructions: "i",
		});
		const renamed = await writeWorkspaceSkill({
			repoPath: repo.path,
			scope: "project",
			name: "new-name",
			previousSlug: "old-name",
			description: "d",
			instructions: "i",
		});
		expect(renamed.ok).toBe(true);
		if (renamed.ok) {
			expect(renamed.status).toBe("renamed");
		}
		await expect(stat(join(repo.path, ".clinerules", "skills", "old-name"))).rejects.toThrow();
		expect((await stat(join(repo.path, ".clinerules", "skills", "new-name", SKILL_FILE_NAME))).isFile()).toBe(true);
	});

	it("refuses to delete a skill outside Kanban's own directories", async () => {
		await writeSkillFile(join(repo.path, ".agents", "skills"), "foreign", skillMarkdown("foreign", "d", "i"));
		const result = await removeWorkspaceSkill({ repoPath: repo.path, slug: "foreign" });
		expect(result.removed).toBe(false);
		expect(result.error).toContain("not in one of Kanban's skill directories");
		await expect(stat(join(repo.path, ".agents", "skills", "foreign", SKILL_FILE_NAME))).resolves.toBeTruthy();
	});

	it("promotes a global skill into the project and indexes it exactly once", async () => {
		await writeWorkspaceSkill({
			repoPath: repo.path,
			scope: "global",
			name: "weekly-report",
			description: "Summarise git activity.",
			instructions: "# Steps\n1. Read the commits.",
		});

		const first = await promoteSkillIntoProject({ repoPath: repo.path, slug: "weekly-report" });
		expect(first.ok).toBe(true);
		expect(first.status).toBe("promoted");
		expect(first.docFile).toBe("AGENTS.md");
		expect((await stat(join(repo.path, ".clinerules", "skills", "weekly-report", SKILL_FILE_NAME))).isFile()).toBe(
			true,
		);
		const doc = await readFile(join(repo.path, "AGENTS.md"), "utf8");
		expect(doc).toContain(SKILLS_DOC_BLOCK_START);
		expect(doc).toContain(".clinerules/skills/weekly-report/SKILL.md");

		const second = await promoteSkillIntoProject({ repoPath: repo.path, slug: "weekly-report" });
		expect(second.status).toBe("already_present");
		const reRead = await readFile(join(repo.path, "AGENTS.md"), "utf8");
		expect(reRead.split(SKILLS_DOC_BLOCK_START)).toHaveLength(2);
	});
});
