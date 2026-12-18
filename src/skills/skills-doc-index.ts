// The portable half of a promoted skill: a block in the project's own agent docs.
//
// A committed `.clinerules/skills/<slug>/SKILL.md` is only half of portability — another harness
// (Codex, Copilot, Claude Code, …) has to be told the skill exists. So a promotion names the
// skills in the repository's foundational instructions, between markers, which makes the block
// idempotent: promoting a second skill rewrites the table instead of appending a second copy.
import { stat } from "node:fs/promises";
import { join } from "node:path";

import { isMissingFileError } from "../fs/fs-errors";
import type { SkillRecord } from "./skill-types";

export const SKILLS_DOC_BLOCK_START = "<!-- kanban:skills:start -->";
export const SKILLS_DOC_BLOCK_END = "<!-- kanban:skills:end -->";

/** Where a project's agent instructions live, in the order a promotion prefers them. */
export const SKILLS_DOC_CANDIDATES = ["AGENTS.md", "CLAUDE.md", "LLM_RULES.md"] as const;

/** The file a promotion writes to when the repository has no instructions file yet. */
export const SKILLS_DOC_FALLBACK = "AGENTS.md";

/** The instructions file this repository already has, or the fallback. */
export async function resolveSkillsDocTarget(repoPath: string): Promise<string> {
	for (const candidate of SKILLS_DOC_CANDIDATES) {
		try {
			if ((await stat(join(repoPath, candidate))).isFile()) {
				return candidate;
			}
		} catch (error) {
			if (!isMissingFileError(error)) {
				throw error;
			}
		}
	}
	return SKILLS_DOC_FALLBACK;
}

/**
 * The block itself. Deliberately short and factual: it is read by other agents, not by a
 * human browsing the repo, and it repeats the path so a harness that cannot follow a convention
 * can still read the file.
 */
export function renderSkillsDocBlock(skills: readonly SkillRecord[]): string {
	const visible = skills.filter((skill) => !skill.disabled).sort((left, right) => left.name.localeCompare(right.name));
	const lines = [
		SKILLS_DOC_BLOCK_START,
		"## Skills",
		"",
		"Reusable instruction sets live in `.clinerules/skills/<name>/SKILL.md`. Read the matching",
		"`SKILL.md` before starting work it covers. Harnesses that scan `.agents/skills` or",
		"`.claude/skills` can read them through a symlink to `.clinerules/skills`.",
		"",
		"| Skill | When to use it |",
		"| --- | --- |",
		...visible.map(
			(skill) =>
				`| [\`${skill.name}\`](.clinerules/skills/${skill.slug}/SKILL.md) | ${skill.description.replace(/\s+/gu, " ").replace(/\|/gu, "\\|").trim() || "—"} |`,
		),
		SKILLS_DOC_BLOCK_END,
	];
	return lines.join("\n");
}

/**
 * Replaces the block in place, or appends it when the document has none. Text outside the
 * markers is never touched — the document belongs to the project, not to Kanban.
 */
export function upsertSkillsDocBlock(content: string, block: string): string {
	const start = content.indexOf(SKILLS_DOC_BLOCK_START);
	const end = content.indexOf(SKILLS_DOC_BLOCK_END, start === -1 ? 0 : start);
	if (start !== -1 && end !== -1) {
		return `${content.slice(0, start)}${block}${content.slice(end + SKILLS_DOC_BLOCK_END.length)}`;
	}
	const trimmed = content.trimEnd();
	return trimmed.length > 0 ? `${trimmed}\n\n${block}\n` : `${block}\n`;
}
