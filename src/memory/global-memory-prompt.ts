// The prompts for the machine-wide memory pass, plus the shape of one project's
// memory as it is fed in.
//
// The pass reads the *project memories*, not the raw archives: they are already
// distilled, they are the portable artefact, and the project pass owns and
// consumes the archive on its own schedule.
import { applyTemplate } from "./memory-text";

export const DEFAULT_GLOBAL_MEMORY_CREATION_PROMPT = `You maintain the machine-wide "global memory" of a developer's Kanban install. You are given the existing global memory and the current memory of every registered project on this machine.

Global memory is NOT project memory. It holds what is true across projects and about this machine.

Rules:
- Output ONLY markdown. No preamble and no outer code fence.
- Keep the "## Project shorthands" table exactly as it is, except to add a shorthand the input proves the user actually uses. Never invent one.
- Capture cross-project relations (which repo serves which, what consumes what), shared tooling and infrastructure, and this-machine conventions.
- Do NOT copy project-specific detail here: that belongs in that project's own memory. Do NOT copy machine paths into project memory or .clinerules.
- Never include secrets, tokens or raw transcripts.
- Keep the result under approximately {{max_bytes}} bytes.

Existing global memory:
{{existing_memory}}

Project memories on this machine:
{{projects}}`;

export const DEFAULT_GLOBAL_MEMORY_COMPACTION_PROMPT = `Condense the machine-wide global memory below. Output ONLY markdown.

Rules:
- Keep every durable cross-project fact, relation, and this-machine convention.
- Keep the "## Project shorthands" table verbatim; never drop a row.
- Merge duplicates and drop project-specific detail (that belongs in the project's own memory).
- Do not invent new facts.
- Keep the result under approximately {{max_bytes}} bytes.

Global memory:
{{memory}}`;

export interface GlobalMemoryProjectMemory {
	name: string;
	path: string;
	memory: string;
}

export function renderGlobalMemoryCreationPrompt(input: {
	template: string;
	existingMemory: string;
	projects: readonly GlobalMemoryProjectMemory[];
	maxBytes: number;
}): string {
	return applyTemplate(input.template, {
		existing_memory: input.existingMemory.trim() || "(empty)",
		projects:
			input.projects.length === 0
				? "(no project memory yet)"
				: input.projects
						.map((project) => `### ${project.name} (\`${project.path}\`)\n${project.memory.trim() || "(empty)"}`)
						.join("\n\n"),
		max_bytes: String(input.maxBytes),
	});
}

export function renderGlobalMemoryCompactionPrompt(input: {
	template: string;
	memory: string;
	maxBytes: number;
}): string {
	return applyTemplate(input.template, {
		memory: input.memory.trim(),
		max_bytes: String(input.maxBytes),
	});
}
