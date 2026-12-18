// The skill block of a task's launch prompt.
//
// A skill the user picked in the new-task dialog has to reach the agent deterministically, on
// every runtime (the native Cline session and every PTY agent), so it travels as part of the
// prompt instead of relying on the agent deciding to load it. The block is delimited because
// its body is arbitrary Markdown: the transcript finds it again by marker, never by guessing
// where a variable-length body ends.
const SKILL_BLOCK_START = "<!-- kanban:skill:start -->";
const SKILL_BLOCK_END = "<!-- kanban:skill:end -->";

const SKILL_CLOSING_LINE =
	"Apply the skill above to the request that follows. The request supplies the parameters the skill needs.";

export interface TaskSkillPromptSkill {
	name: string;
	description: string;
	instructions: string;
}

/** The block Kanban prepends, above the user's own request. */
export function buildTaskSkillPromptBlock(skill: TaskSkillPromptSkill): string {
	const description = skill.description.trim();
	return [
		SKILL_BLOCK_START,
		`# Skill: ${skill.name}`,
		...(description ? ["", `_${description}_`] : []),
		"",
		skill.instructions.trim(),
		"",
		SKILL_CLOSING_LINE,
		SKILL_BLOCK_END,
	].join("\n");
}

export function hasTaskSkillBlock(prompt: string): boolean {
	return prompt.includes(SKILL_BLOCK_START);
}

/**
 * Prepends the skill block, keeping the user's request last. An empty prompt and a prompt that
 * already carries a block are returned unchanged, so a re-send or a restore never stacks two.
 */
export function prependTaskSkillPrompt(prompt: string, skill: TaskSkillPromptSkill): string {
	const trimmed = prompt.trim();
	if (!trimmed || hasTaskSkillBlock(trimmed)) {
		return prompt;
	}
	return `${buildTaskSkillPromptBlock(skill)}\n\n${trimmed}`;
}

/** Removes every skill block, leaving the request the user actually typed. */
export function stripTaskSkillPrompt(prompt: string): string {
	if (!hasTaskSkillBlock(prompt)) {
		return prompt;
	}
	let result = prompt;
	let start = result.indexOf(SKILL_BLOCK_START);
	while (start !== -1) {
		const end = result.indexOf(SKILL_BLOCK_END, start);
		if (end === -1) {
			break;
		}
		result = result.slice(0, start) + result.slice(end + SKILL_BLOCK_END.length);
		start = result.indexOf(SKILL_BLOCK_START);
	}
	return result.replace(/^\s*\n/u, "").trim();
}
