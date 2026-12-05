// Filesystem layout for machine-wide global memory.
//
// Nothing here is committed: global memory describes this machine and this
// Kanban install, so it has no repository to belong to. Project memory stays
// repo-local and portable (`.kanban/` in the repo) — the two are deliberately
// different scopes.
import { join } from "node:path";
import { getRuntimeHomePath } from "./project-memory-paths";

export const GLOBAL_MEMORY_FILENAME = "global-memory.md";
export const GLOBAL_MEMORY_CONFIG_FILENAME = "global-memory.json";
export const GLOBAL_MEMORY_STATE_FILENAME = "global-memory-state.json";

/** The curated/learned machine knowledge: shorthands, relations, machine facts. */
export function getGlobalMemoryPath(): string {
	return join(getRuntimeHomePath(), GLOBAL_MEMORY_FILENAME);
}

/** Toggles and the injected-block size budget. */
export function getGlobalMemoryConfigPath(): string {
	return join(getRuntimeHomePath(), GLOBAL_MEMORY_CONFIG_FILENAME);
}

/**
 * Bookkeeping for the background pass (which project memories it has already
 * folded in). Machine-generated, so it is a separate file from the config the
 * user edits.
 */
export function getGlobalMemoryStatePath(): string {
	return join(getRuntimeHomePath(), GLOBAL_MEMORY_STATE_FILENAME);
}
