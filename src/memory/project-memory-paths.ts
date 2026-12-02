// Filesystem layout for per-project memory.
// Memories live inside the repo (`.kanban/`) so they are versioned with the
// project. Raw message history lives in the runtime home and never enters git.
import { homedir } from "node:os";
import { join, resolve } from "node:path";

export const PROJECT_MEMORY_DIR_NAME = ".kanban";
export const PROJECT_MEMORY_FILENAME = "memory.md";
export const PROJECT_MEMORY_CONFIG_FILENAME = "config.json";

export function getProjectMemoryDir(repoRoot: string): string {
	return join(resolve(repoRoot), PROJECT_MEMORY_DIR_NAME);
}

export function getProjectMemoryPath(repoRoot: string): string {
	return join(getProjectMemoryDir(repoRoot), PROJECT_MEMORY_FILENAME);
}

export function getProjectMemoryConfigPath(repoRoot: string): string {
	return join(getProjectMemoryDir(repoRoot), PROJECT_MEMORY_CONFIG_FILENAME);
}

function getRuntimeHomePath(): string {
	return join(homedir(), ".cline", "kanban");
}

/** Global memory defaults (prompts, max size, toggles) shared across projects. */
export function getGlobalMemoryDefaultsPath(): string {
	return join(getRuntimeHomePath(), "memory-defaults.json");
}

/**
 * Local-only raw history archive. Keyed by workspace id under the runtime home,
 * so trimmed/discarded messages never land in the repository.
 */
export function getWorkspaceArchiveDir(workspaceId: string): string {
	return join(getRuntimeHomePath(), "workspaces", workspaceId, "archive");
}

export function getWorkspaceArchivePath(workspaceId: string, taskId: string): string {
	const safeTaskId = taskId.replace(/[^A-Za-z0-9._-]+/g, "_");
	return join(getWorkspaceArchiveDir(workspaceId), `${safeTaskId}.jsonl`);
}
