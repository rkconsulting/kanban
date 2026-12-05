// Reads and writes repo-local memories (`.kanban/memory.md`), the per-project
// memory overrides (`.kanban/config.json`), and the global prompt defaults
// (`~/.cline/kanban/memory-defaults.json`). All writes are atomic.
import { mkdir, readFile, rm, stat } from "node:fs/promises";
import { dirname } from "node:path";
import { updateProjectConfig } from "../config/project-config";
import { lockedFileSystem } from "../fs/locked-file-system";
import { getGlobalMemoryDefaultsPath, getProjectMemoryConfigPath, getProjectMemoryPath } from "./project-memory-paths";
import {
	normalizeProjectMemoryOverrides,
	normalizeProjectMemoryPromptOverrides,
	type ProjectMemoryOverrides,
	type ProjectMemoryPromptOverrides,
	type ProjectMemorySettings,
	resolveProjectMemorySettings,
} from "./project-memory-settings";

export interface ProjectMemorySize {
	bytes: number;
	approxTokens: number;
	files: number;
	updatedAt: number | null;
}

async function readTextFileOrNull(path: string): Promise<string | null> {
	try {
		return await readFile(path, "utf8");
	} catch {
		return null;
	}
}

export async function loadProjectMemoryContent(repoRoot: string): Promise<string> {
	return (await readTextFileOrNull(getProjectMemoryPath(repoRoot))) ?? "";
}

export async function saveProjectMemoryContent(repoRoot: string, content: string): Promise<void> {
	const path = getProjectMemoryPath(repoRoot);
	await mkdir(dirname(path), { recursive: true });
	const normalized = content.trim().length > 0 ? `${content.replace(/\s+$/u, "")}\n` : "";
	await lockedFileSystem.writeTextFileAtomic(path, normalized, { executable: false });
}

export async function clearProjectMemoryContent(repoRoot: string): Promise<void> {
	await rm(getProjectMemoryPath(repoRoot), { force: true });
}

async function readJsonOverrides<T extends object>(path: string, normalize: (raw: unknown) => T): Promise<T> {
	const raw = await readTextFileOrNull(path);
	if (!raw) {
		return normalize(null);
	}
	try {
		return normalize(JSON.parse(raw));
	} catch {
		return normalize(null);
	}
}

async function writeJsonOverrides<T extends object>(path: string, value: T): Promise<void> {
	await mkdir(dirname(path), { recursive: true });
	await lockedFileSystem.writeJsonFileAtomic(path, value, { lock: null });
}

export async function loadProjectMemoryOverrides(repoRoot: string): Promise<ProjectMemoryOverrides> {
	return await readJsonOverrides(getProjectMemoryConfigPath(repoRoot), normalizeProjectMemoryOverrides);
}

export async function saveProjectMemoryOverrides(
	repoRoot: string,
	overrides: ProjectMemoryOverrides,
): Promise<ProjectMemoryOverrides> {
	const normalized = normalizeProjectMemoryOverrides(overrides);
	// `.kanban/config.json` also holds project-scoped settings owned by other features
	// (linked projects), so memory only ever patches its own keys.
	await updateProjectConfig(repoRoot, {
		enabled: normalized.enabled ?? null,
		consolidationEnabled: normalized.consolidationEnabled ?? null,
		compactionEnabled: normalized.compactionEnabled ?? null,
		maxBytes: normalized.maxBytes ?? null,
	});
	return normalized;
}

export async function loadGlobalMemoryPrompts(): Promise<ProjectMemoryPromptOverrides> {
	return await readJsonOverrides(getGlobalMemoryDefaultsPath(), normalizeProjectMemoryPromptOverrides);
}

export async function saveGlobalMemoryPrompts(
	prompts: ProjectMemoryPromptOverrides,
): Promise<ProjectMemoryPromptOverrides> {
	const normalized = normalizeProjectMemoryPromptOverrides(prompts);
	await writeJsonOverrides(getGlobalMemoryDefaultsPath(), normalized);
	return normalized;
}

export async function resolveEffectiveProjectMemorySettings(repoRoot: string): Promise<ProjectMemorySettings> {
	const [globalPrompts, projectOverrides] = await Promise.all([
		loadGlobalMemoryPrompts(),
		loadProjectMemoryOverrides(repoRoot),
	]);
	return resolveProjectMemorySettings(globalPrompts, projectOverrides);
}

export async function getProjectMemorySize(repoRoot: string): Promise<ProjectMemorySize> {
	const path = getProjectMemoryPath(repoRoot);
	try {
		const info = await stat(path);
		const bytes = info.size;
		return {
			bytes,
			approxTokens: Math.ceil(bytes / 4),
			files: 1,
			updatedAt: info.mtimeMs,
		};
	} catch {
		return { bytes: 0, approxTokens: 0, files: 0, updatedAt: null };
	}
}
