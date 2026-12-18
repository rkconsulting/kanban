// Writing a `SKILL.md`.
//
// Reading is the SDK's job (`parseSkillConfigFromMarkdown`), because the runtime is the
// authority on what it will load. Writing is ours, and it emits the smallest document the
// Agent Skills specification allows: YAML frontmatter with `name` and `description`, then the
// instructions as Markdown. Scalars are JSON-quoted, which is valid YAML and avoids every
// quoting trap a description containing `:` or `"` would otherwise create.
import { normalizeSkillSlug } from "./skill-paths";
import type { SkillRecord } from "./skill-types";

export interface SkillMarkdownInput {
	name: string;
	description: string;
	instructions: string;
}

export function renderSkillMarkdown(input: SkillMarkdownInput): string {
	const name = normalizeSkillSlug(input.name);
	const description = input.description.trim();
	const body = input.instructions.trim();
	return [
		"---",
		`name: ${JSON.stringify(name)}`,
		`description: ${JSON.stringify(description)}`,
		"---",
		"",
		body,
		"",
	].join("\n");
}

/** One line for a chip, a table cell or the session index. */
export function describeSkillForIndex(skill: Pick<SkillRecord, "name" | "description">): string {
	const description = skill.description.replace(/\s+/gu, " ").trim();
	return description ? `**${skill.name}** — ${description}` : `**${skill.name}**`;
}
