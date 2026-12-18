// The `skill_create` tool: authoring a reusable instruction set from inside a task.
//
// The user's cue is conversational ("this has to be done every week — make me a skill for it"),
// so the agent needs a writer that knows the format and the two scopes. The file is written where
// the agent already works (`cwd`, i.e. the task worktree), which means a project skill travels
// with the task's own commit instead of appearing in the user's checkout behind their back.
import type { AgentTool } from "@clinebot/shared";

import { writeWorkspaceSkill } from "./cline-skills";

export const SKILL_CREATE_TOOL_NAME = "skill_create";

const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;

export const SKILL_CREATE_TOOL_DESCRIPTION = `Create a reusable skill: instructions the user can attach to a future task, or that you can load by name.

A skill is a folder with a \`SKILL.md\` (YAML frontmatter + Markdown instructions) that the agent runtime discovers. Use this tool when the user says work should be repeatable ("we do this every week", "make a skill for this", "turn this into a checklist").

Arguments:
- **name** — the skill id: lowercase letters, numbers and hyphens (it is also the folder name).
- **description** — one or two sentences saying what the skill does and **when to use it**. This is the only thing the agent sees before loading the skill, so name the trigger conditions.
- **instructions** — the Markdown body. Put the steps, the inputs the user must supply, the output format and edge cases here. Write it as a procedure for another agent, not as a summary of what you did.
- **scope** — \`global\` (default) for a capability that applies to every project on this machine; \`project\` to commit it with this repository.
- **overwrite** — set \`true\` to replace a different skill that already has this name.

A **project** skill is written inside this task's worktree, so it reaches the branch when this task lands. Nothing outside Kanban's two skill directories is ever written.`;

export const SKILL_CREATE_TOOL_INPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		name: { type: "string", description: "Skill id: lowercase letters, numbers and hyphens." },
		description: {
			type: "string",
			description: "What the skill does and when to use it — the text the agent matches on.",
		},
		instructions: { type: "string", description: "The Markdown body of SKILL.md." },
		scope: {
			type: "string",
			enum: ["global", "project"],
			description: "Global (default) or committed with this project.",
		},
		overwrite: { type: "boolean", description: "Replace a different skill with the same name." },
	},
	required: ["name", "description", "instructions"],
	additionalProperties: false,
};

export interface SkillCreateToolInput {
	name: string;
	description: string;
	instructions: string;
	scope: "global" | "project";
	overwrite: boolean;
}

function readString(record: Record<string, unknown>, key: string): string {
	const value = record[key];
	return typeof value === "string" ? value.trim() : "";
}

export function parseSkillCreateToolInput(raw: unknown): SkillCreateToolInput {
	const record = (raw ?? {}) as Record<string, unknown>;
	const name = readString(record, "name");
	if (!name) {
		throw new Error('skill_create requires a "name" for the skill.');
	}
	if (name.length > MAX_NAME_LENGTH) {
		throw new Error(`The skill name may be at most ${MAX_NAME_LENGTH} characters.`);
	}
	const description = readString(record, "description");
	if (!description) {
		throw new Error('skill_create requires a "description" saying what the skill does and when to use it.');
	}
	if (description.length > MAX_DESCRIPTION_LENGTH) {
		throw new Error(`The description may be at most ${MAX_DESCRIPTION_LENGTH} characters.`);
	}
	const instructions = typeof record.instructions === "string" ? record.instructions.trim() : "";
	if (!instructions) {
		throw new Error('skill_create requires "instructions" (the Markdown body of SKILL.md).');
	}
	return {
		name,
		description,
		instructions,
		scope: record.scope === "project" ? "project" : "global",
		overwrite: record.overwrite === true,
	};
}

export function createSkillCreateTool(options: { cwd: string }): AgentTool {
	return {
		name: SKILL_CREATE_TOOL_NAME,
		description: SKILL_CREATE_TOOL_DESCRIPTION,
		inputSchema: SKILL_CREATE_TOOL_INPUT_SCHEMA,
		execute: async (input: unknown) => {
			const parsed = parseSkillCreateToolInput(input);
			const result = await writeWorkspaceSkill({
				repoPath: options.cwd,
				scope: parsed.scope,
				name: parsed.name,
				description: parsed.description,
				instructions: parsed.instructions,
				...(parsed.overwrite ? { overwrite: true } : {}),
			});
			if (!result.ok) {
				return { ok: false, error: result.error };
			}
			return {
				ok: true,
				status: result.status,
				id: result.skill.id,
				scope: result.skill.scope,
				path: result.skill.path,
				note:
					parsed.scope === "project"
						? "Written inside this task's worktree: it reaches the branch when this task lands."
						: "Available to every project on this machine.",
			};
		},
	};
}
