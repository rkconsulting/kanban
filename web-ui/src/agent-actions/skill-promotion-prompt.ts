// The brief a "copy this skill into the project" task runs.
//
// Promotion is one deterministic command plus a normal landing: the command copies the skill and
// rewrites the project's skills index, and `task_land` commits and pushes it. Nothing here asks
// the agent to edit either file by hand — a hand-written doc block would drift from the skills
// the repository actually has.
export interface SkillPromotionTarget {
	name: string;
	slug: string;
	description: string;
}

export function buildSkillPromotionPrompt(skill: SkillPromotionTarget): string {
	const description = skill.description.trim();
	return [
		`Promote the global skill \`${skill.name}\` into this project so it is committed and usable outside Kanban.`,
		"",
		description ? `What the skill does: ${description}` : "",
		"",
		"## What to do",
		"",
		`1. Run \`kanban skill promote ${skill.slug}\`. It copies the skill to \`.clinerules/skills/${skill.slug}/SKILL.md\` and rewrites the skills index block in this project's agent instructions (AGENTS.md, or CLAUDE.md / LLM_RULES.md when that is what the repository has). Do not hand-edit either file: the command is idempotent and writes the index itself.`,
		"2. If it reports `already_present`, say so and stop — there is nothing to commit.",
		"3. Otherwise confirm `git status` lists only the skill directory and the instructions file, then land this work.",
		"4. In the landing report, say what the skill is for, which instructions file now names it, and that other harnesses can read `.clinerules/skills` directly (or via a `.agents/skills` symlink).",
		"",
		"## Notes",
		"",
		"- Do not change the skill's content in this task; it is being copied verbatim.",
		"- Do not create or edit any other skill.",
	]
		.join("\n")
		.replace(/\n{3,}/gu, "\n\n")
		.trim();
}
