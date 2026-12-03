// Renders the memory block injected into agent sessions and builds the prompts
// used by the consolidation and compaction LLM passes.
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

export function resolveProjectMemoryPromptSettings(settings: ProjectMemorySettings): {
	creationPrompt: string;
	compactionPrompt: string;
} {
	return {
		creationPrompt: settings.creationPrompt,
		compactionPrompt: settings.compactionPrompt,
	};
}

function applyTemplate(template: string, values: Record<string, string>): string {
	let result = template;
	for (const [token, value] of Object.entries(values)) {
		result = result.replaceAll(`{{${token}}}`, value);
	}
	return result;
}

function boundText(text: string, maxBytes: number | undefined): string {
	if (typeof maxBytes !== "number" || !Number.isFinite(maxBytes) || maxBytes <= 0) {
		return text;
	}
	const buffer = Buffer.from(text, "utf8");
	if (buffer.byteLength <= maxBytes) {
		return text;
	}
	const suffix = "\n\n[memory truncated]";
	const limit = Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"));
	return `${buffer.subarray(0, limit).toString("utf8")}${suffix}`;
}
