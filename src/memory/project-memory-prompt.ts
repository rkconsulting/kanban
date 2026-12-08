// Renders the memory block injected into agent sessions and builds the prompts
// used by the consolidation and compaction LLM passes.
import { applyTemplate, boundText } from "./memory-text";
import type { ProjectMemorySettings } from "./project-memory-settings";

const DEFAULT_KANBAN_COMMAND = "kanban";

export function renderProjectMemoryInjectionBlock(input: {
	content: string;
	commandPrefix?: string;
	maxBytes?: number;
}): string | null {
	const trimmed = input.content.trim();
	if (!trimmed) {
		return null;
	}
	const command = input.commandPrefix?.trim() || DEFAULT_KANBAN_COMMAND;
	const bounded = boundText(trimmed, input.maxBytes);
	return `# Project Memory

Persistent notes for this repository, maintained automatically across tasks. Treat this as authoritative project context and prefer it over assumptions.

To save a durable fact for future tasks, append it with: \`${command} memory append "<fact>"\`. It is safe to run from a task worktree — Kanban resolves it to this project's memory.

<project-memory>
${bounded}
</project-memory>`;
}

export function renderMemoryCreationPrompt(input: {
	template: string;
	existingMemory: string;
	history: string;
	maxBytes: number;
}): string {
	return applyTemplate(input.template, {
		existing_memory: input.existingMemory.trim() || "(empty)",
		history: input.history.trim() || "(no new activity)",
		max_bytes: String(input.maxBytes),
	});
}

export function renderMemoryCompactionPrompt(input: { template: string; memory: string; maxBytes: number }): string {
	return applyTemplate(input.template, {
		memory: input.memory.trim(),
		max_bytes: String(input.maxBytes),
	});
}

/**
 * Prompt for merging two memory versions that git could not reconcile. `base` is the
 * common ancestor, `ours` the local copy and `theirs` the incoming one.
 */
export function renderMemoryMergePrompt(input: {
	template: string;
	base: string;
	ours: string;
	theirs: string;
	maxBytes: number;
}): string {
	return applyTemplate(input.template, {
		base: input.base.trim() || "(empty)",
		ours: input.ours.trim() || "(empty)",
		theirs: input.theirs.trim() || "(empty)",
		max_bytes: String(input.maxBytes),
	});
}

export function resolveProjectMemoryPromptSettings(settings: ProjectMemorySettings): {
	creationPrompt: string;
	compactionPrompt: string;
	mergePrompt: string;
} {
	return {
		creationPrompt: settings.creationPrompt,
		compactionPrompt: settings.compactionPrompt,
		mergePrompt: settings.mergePrompt,
	};
}
