// `kanban skill <list|show|promote>` — skills are files, so these commands need no runtime.
//
// They run in the directory they are invoked from, deliberately: `promote` is meant to be run
// inside a task worktree, where the copy it writes is committed and landed like any other work.
// Resolving the workspace (which remaps a worktree to the user's checkout) would put the write
// in the wrong place.
import { resolve } from "node:path";

import type { Command } from "commander";
import { promoteSkillIntoProject } from "../cline-sdk/cline-skill-promotion";
import { findWorkspaceSkill, listWorkspaceSkills } from "../cline-sdk/cline-skills";
import type { SkillRecord } from "../skills/skill-types";

function writeJson(payload: unknown): void {
	process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
}

function summarize(skill: SkillRecord): Record<string, unknown> {
	return {
		id: skill.id,
		name: skill.name,
		slug: skill.slug,
		scope: skill.scope,
		description: skill.description,
		path: skill.path,
		editable: skill.editable,
		disabled: skill.disabled,
	};
}

function resolveRepoPath(projectPath: string | undefined): string {
	return projectPath?.trim() ? resolve(projectPath.trim()) : process.cwd();
}

export function registerSkillCommand(program: Command): void {
	const skill = program
		.command("skill")
		.description("Skills: reusable instruction sets the agent runtime discovers (SKILL.md).");

	skill
		.command("list")
		.description("List the skills this workspace can reach.")
		.option("--project-path <path>", "Repository path. Defaults to the current directory.")
		.action(async (options: { projectPath?: string }) => {
			const repoPath = resolveRepoPath(options.projectPath);
			const skills = await listWorkspaceSkills(repoPath);
			writeJson({ ok: true, workspacePath: repoPath, skills: skills.map(summarize) });
		});

	skill
		.command("show")
		.description("Print one skill's SKILL.md body.")
		.argument("<slug>", "Skill directory name.")
		.option("--project-path <path>", "Repository path. Defaults to the current directory.")
		.action(async (slug: string, options: { projectPath?: string }) => {
			const repoPath = resolveRepoPath(options.projectPath);
			const found = await findWorkspaceSkill(repoPath, { slug });
			if (!found) {
				writeJson({ ok: false, error: `No skill named "${slug}" was found in ${repoPath}.` });
				process.exitCode = 1;
				return;
			}
			writeJson({ ok: true, ...summarize(found), instructions: found.instructions });
		});

	skill
		.command("promote")
		.description(
			"Copy a global skill into this repository, name it in the project's agent docs, and leave both for the task's land.",
		)
		.argument("<slug>", "Skill directory name.")
		.option("--project-path <path>", "Repository path. Defaults to the current directory.")
		.option("--doc <file>", "Instructions file to index it in (AGENTS.md, CLAUDE.md, …).")
		.action(async (slug: string, options: { projectPath?: string; doc?: string }) => {
			const repoPath = resolveRepoPath(options.projectPath);
			const result = await promoteSkillIntoProject({
				repoPath,
				slug,
				...(options.doc ? { docFile: options.doc } : {}),
			});
			writeJson({ ...result, workspacePath: repoPath });
			if (!result.ok) {
				process.exitCode = 1;
			}
		});
}
