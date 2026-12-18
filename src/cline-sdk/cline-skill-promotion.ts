// Promoting a skill into a project: the portable path.
//
// A global skill is machine-local, so another harness (or another machine) can only use it if
// it is committed with the project *and* the project's foundational instructions say it exists.
// This module copies the skill into `.clinerules/skills` and rewrites that index block; the
// commit itself belongs to the task that ran the promotion.
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { skillDirectoryPath, skillFilePath } from "../skills/skill-paths";
import { renderSkillsDocBlock, resolveSkillsDocTarget, upsertSkillsDocBlock } from "../skills/skills-doc-index";
import { listWorkspaceSkills, resolveWorkspaceSkillRoots } from "./cline-skills";

export type PromoteSkillStatus = "promoted" | "already_present";

export interface PromoteSkillResult {
	ok: boolean;
	status: PromoteSkillStatus | null;
	/** The project copy of the skill, once written. */
	skillPath: string | null;
	/** The instructions file the index block was written to. */
	docPath: string | null;
	docFile: string | null;
	error?: string;
}

/**
 * Copy a skill into a repository and name it in that repository's own agent docs.
 *
 * This is the portability path: a global skill is machine-local, so another harness (or another
 * machine) can only use it if it is committed with the project *and* the project's foundational
 * instructions say it exists. The write happens in whatever checkout `repoPath` names — a task
 * worktree, in practice, so the change lands through the normal task flow.
 */
export async function promoteSkillIntoProject(input: {
	repoPath: string;
	slug: string;
	/** Override the instructions file (default: first of AGENTS.md, CLAUDE.md, LLM_RULES.md). */
	docFile?: string;
}): Promise<PromoteSkillResult> {
	const all = await listWorkspaceSkills(input.repoPath);
	// A second promotion finds the project copy first; that is idempotency, not an error — the
	// doc block is still re-checked below, so a hand-deleted index is repaired.
	const source =
		all.find((skill) => skill.slug === input.slug && skill.scope === "global") ??
		all.find((skill) => skill.slug === input.slug && skill.scope === "project") ??
		null;
	if (!source) {
		return {
			ok: false,
			status: null,
			skillPath: null,
			docPath: null,
			docFile: null,
			error: `No skill named "${input.slug}" was found.`,
		};
	}
	const roots = resolveWorkspaceSkillRoots(input.repoPath);
	if (!roots) {
		return {
			ok: false,
			status: null,
			skillPath: null,
			docPath: null,
			docFile: null,
			error: "Skills are unavailable for this workspace.",
		};
	}
	const content = await readFile(source.path, "utf8");
	const targetPath = skillFilePath(roots.project, source.slug);
	const existingContent = await readFile(targetPath, "utf8").catch(() => null);
	if (existingContent !== content) {
		await mkdir(skillDirectoryPath(roots.project, source.slug), { recursive: true });
		await writeFile(targetPath, content, "utf8");
	}

	const docFile = input.docFile?.trim() || (await resolveSkillsDocTarget(input.repoPath));
	const docPath = join(input.repoPath, docFile);
	const projectSkills = (await listWorkspaceSkills(input.repoPath)).filter((skill) => skill.scope === "project");
	const block = renderSkillsDocBlock(projectSkills);
	const previousDoc = await readFile(docPath, "utf8").catch(() => null);
	const nextDoc = upsertSkillsDocBlock(previousDoc ?? "", block);
	if (nextDoc !== previousDoc) {
		await writeFile(docPath, nextDoc, "utf8");
	}
	const skillChanged = existingContent !== content;
	const docChanged = nextDoc !== previousDoc;
	return {
		ok: true,
		status: skillChanged || docChanged ? "promoted" : "already_present",
		skillPath: targetPath,
		docPath,
		docFile,
	};
}
