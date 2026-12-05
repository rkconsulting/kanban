// `<repo>/.kanban/config.json` is one project-scoped file with several owners
// (project-memory overrides, linked projects). A writer may only change its own
// keys, so every write goes through the merge helper here: unknown and
// not-yet-known keys survive a save instead of being clobbered by whichever
// feature wrote last.
import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";

import { lockedFileSystem } from "../fs/locked-file-system";
import { getProjectMemoryConfigPath, getProjectMemoryDir } from "../memory/project-memory-paths";

export type ProjectConfigRecord = Record<string, unknown>;

function isPlainRecord(value: unknown): value is ProjectConfigRecord {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

/** Raw config object. An unreadable or malformed file is treated as empty. */
export async function readProjectConfig(repoRoot: string): Promise<ProjectConfigRecord> {
	const path = getProjectMemoryConfigPath(repoRoot);
	try {
		const raw = await readFile(path, "utf8");
		const parsed: unknown = JSON.parse(raw);
		return isPlainRecord(parsed) ? parsed : {};
	} catch {
		return {};
	}
}

/**
 * Merge `patch` into the project config.
 *
 * A key set to `undefined` is left untouched; a key set to `null` is removed. That makes a
 * "save my feature's settings" call unable to resurrect or duplicate keys owned by another
 * feature.
 */
export async function updateProjectConfig(repoRoot: string, patch: ProjectConfigRecord): Promise<ProjectConfigRecord> {
	const current = await readProjectConfig(repoRoot);
	const next: ProjectConfigRecord = { ...current };
	for (const [key, value] of Object.entries(patch)) {
		if (value === undefined) {
			continue;
		}
		if (value === null) {
			delete next[key];
			continue;
		}
		next[key] = value;
	}
	await mkdir(getProjectMemoryDir(repoRoot), { recursive: true });
	const path = getProjectMemoryConfigPath(repoRoot);
	await mkdir(dirname(path), { recursive: true });
	await lockedFileSystem.writeJsonFileAtomic(path, next, { lock: null });
	return next;
}
