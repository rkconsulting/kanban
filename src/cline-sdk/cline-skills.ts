// Skills: read the ones the agent runtime discovered, write the two Kanban owns.
//
// The runtime is the authority here. It decides which directories are scanned, what a
// `SKILL.md` means, and which id a skill answers to. So discovery, parsing and the search
// list all come from `@clinebot/core`; this module only adds the two things Kanban needs on
// top — a stable list for the picker, and a guarded way to create, edit and delete a skill.
// Nothing outside the project and global roots is ever written.
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

import { parseSkillConfigFromMarkdown, resolveSkillsConfigSearchPaths } from "@clinebot/core";

import { reportRuntimeWarning } from "../core/runtime-logger";
import { isMissingFileError } from "../fs/fs-errors";
import { discoverSkillFiles } from "../skills/skill-discovery";
import { renderSkillMarkdown } from "../skills/skill-markdown";
import {
	classifySkillPath,
	isManagedSkillFile,
	normalizeSkillSlug,
	resolveSkillRoots,
	type SkillRoots,
	skillDirectoryPath,
	skillFilePath,
	validateSkillSlug,
} from "../skills/skill-paths";
import type { SkillRecord } from "../skills/skill-types";

const SCOPE_RANK = { project: 0, global: 1, other: 2 } as const;

function skillIdFor(name: string, fallbackSlug: string): string {
	return (name.trim() || fallbackSlug).toLowerCase();
}

async function readSkillFile(filePath: string, slug: string, roots: SkillRoots): Promise<SkillRecord> {
	const [content, stats] = await Promise.all([readFile(filePath, "utf8"), stat(filePath)]);
	const config = parseSkillConfigFromMarkdown(content, slug);
	const scope = classifySkillPath(filePath, roots);
	const name = config.name?.trim() || slug;
	return {
		id: skillIdFor(name, slug),
		name,
		slug,
		description: config.description?.trim() ?? "",
		instructions: config.instructions.trim(),
		scope,
		path: filePath,
		directory: dirname(filePath),
		editable: scope !== "other",
		disabled: config.disabled === true,
		updatedAt: stats.mtimeMs,
	};
}

async function readSkillIfPresent(filePath: string, slug: string, roots: SkillRoots): Promise<SkillRecord | null> {
	try {
		return await readSkillFile(filePath, slug, roots);
	} catch (error) {
		if (isMissingFileError(error)) {
			return null;
		}
		throw error;
	}
}

/** Both writable roots plus the search list, or `null` when the runtime's list has no Cline dir. */
export function resolveWorkspaceSkillRoots(repoPath: string): SkillRoots | null {
	const searchPaths = resolveSkillsConfigSearchPaths(repoPath);
	const roots = resolveSkillRoots({ repoPath, searchPaths });
	if (!roots) {
		reportRuntimeWarning(
			"Cline reported no global skills directory; project and global skills are unavailable for this workspace.",
		);
	}
	return roots;
}

/** Every skill the runtime can reach from this workspace, project first. */
export async function listWorkspaceSkills(repoPath: string): Promise<SkillRecord[]> {
	const roots = resolveWorkspaceSkillRoots(repoPath);
	if (!roots) {
		return [];
	}
	const files = await discoverSkillFiles(roots.searchPaths);
	const records = await Promise.all(
		files.map((file) => readSkillIfPresent(file.filePath, file.slug, roots).catch(() => null)),
	);
	return records
		.filter((record): record is SkillRecord => record !== null)
		.sort((left, right) => SCOPE_RANK[left.scope] - SCOPE_RANK[right.scope] || left.name.localeCompare(right.name));
}

/** A skill by directory slug, or by the id the agent resolves. Project wins over global. */
export async function findWorkspaceSkill(
	repoPath: string,
	lookup: { slug?: string; id?: string },
): Promise<SkillRecord | null> {
	const slug = lookup.slug?.trim();
	const id = lookup.id?.trim().toLowerCase();
	for (const skill of await listWorkspaceSkills(repoPath)) {
		if (slug ? skill.slug === slug : id ? skill.id === id || skill.slug === id : false) {
			return skill;
		}
	}
	return null;
}

/**
 * The skill a task asked for. Looked up from the worktree as well as the repository, because
 * an agent can create a project skill inside its own worktree before it is landed.
 */
export async function resolveSkillForLaunch(input: {
	repoPath: string;
	worktreePath?: string | null;
	skillId: string;
}): Promise<SkillRecord | null> {
	const repoPath = input.repoPath.trim();
	const skillId = input.skillId.trim().toLowerCase();
	if (!repoPath || !skillId) {
		return null;
	}
	const worktreePath = input.worktreePath?.trim();
	const searchPaths = [
		...new Set([
			...(worktreePath ? resolveSkillsConfigSearchPaths(worktreePath) : []),
			...resolveSkillsConfigSearchPaths(repoPath),
		]),
	];
	const roots = resolveSkillRoots({ repoPath, searchPaths });
	if (!roots) {
		return null;
	}
	for (const file of await discoverSkillFiles(roots.searchPaths)) {
		const skill = await readSkillIfPresent(file.filePath, file.slug, roots).catch(() => null);
		if (skill && (skill.id === skillId || skill.slug === skillId)) {
			return skill;
		}
	}
	return null;
}

export type WriteSkillStatus = "created" | "updated" | "renamed" | "unchanged";

export type WriteSkillResult =
	| { ok: true; status: WriteSkillStatus; skill: SkillRecord }
	| { ok: false; error: string };

export interface WriteWorkspaceSkillInput {
	repoPath: string;
	scope: "project" | "global";
	name: string;
	description: string;
	instructions: string;
	/** The skill being edited; when its slug changes the old directory is removed. */
	previousSlug?: string;
	overwrite?: boolean;
}

/**
 * Create, replace or rename a skill in one of Kanban's two roots.
 *
 * Every refusal names the reason: a click that silently does nothing is the failure this
 * feature is most likely to be judged by.
 */
export async function writeWorkspaceSkill(input: WriteWorkspaceSkillInput): Promise<WriteSkillResult> {
	const slug = normalizeSkillSlug(input.name);
	const slugError = validateSkillSlug(slug);
	if (slugError) {
		return { ok: false, error: slugError };
	}
	if (!input.description.trim()) {
		return { ok: false, error: "A skill needs a description: it is how the agent knows when to use it." };
	}
	if (!input.instructions.trim()) {
		return { ok: false, error: "A skill needs instructions." };
	}
	const roots = resolveWorkspaceSkillRoots(input.repoPath);
	if (!roots) {
		return { ok: false, error: "Skills are unavailable for this workspace." };
	}
	const root = input.scope === "project" ? roots.project : roots.global;
	const targetPath = skillFilePath(root, slug);
	const previousSlug = input.previousSlug?.trim();
	const renamed = Boolean(previousSlug && previousSlug !== slug);
	const existing = await readSkillIfPresent(targetPath, slug, roots);
	if (existing && !input.overwrite && !renamed) {
		return {
			ok: false,
			error: `A ${input.scope} skill named "${slug}" already exists at ${targetPath}. Pass overwrite to replace it.`,
		};
	}
	const content = renderSkillMarkdown({
		name: slug,
		description: input.description,
		instructions: input.instructions,
	});
	const unchanged = existing !== null && (await readFile(targetPath, "utf8").catch(() => "")) === content;
	if (!unchanged) {
		await mkdir(skillDirectoryPath(root, slug), { recursive: true });
		await writeFile(targetPath, content, "utf8");
	}
	if (renamed && previousSlug) {
		await removeSkillDirectory(root, previousSlug, roots);
	}
	const skill = await readSkillFile(targetPath, slug, roots);
	const status: WriteSkillStatus = renamed
		? "renamed"
		: existing === null
			? "created"
			: unchanged
				? "unchanged"
				: "updated";
	return { ok: true, status, skill };
}

async function removeSkillDirectory(root: string, slug: string, roots: SkillRoots): Promise<boolean> {
	const path = skillFilePath(root, slug);
	if (!isManagedSkillFile(path, roots)) {
		return false;
	}
	try {
		await rm(skillDirectoryPath(root, slug), { recursive: true, force: true });
		return true;
	} catch (error) {
		if (isMissingFileError(error)) {
			return false;
		}
		throw error;
	}
}

export interface RemoveWorkspaceSkillResult {
	removed: boolean;
	path: string | null;
	error?: string;
}

/** Delete a skill. Only Kanban's own roots can be touched; a foreign skill is reported instead. */
export async function removeWorkspaceSkill(input: {
	repoPath: string;
	slug: string;
}): Promise<RemoveWorkspaceSkillResult> {
	const roots = resolveWorkspaceSkillRoots(input.repoPath);
	if (!roots) {
		return { removed: false, path: null, error: "Skills are unavailable for this workspace." };
	}
	const skill = await findWorkspaceSkill(input.repoPath, { slug: input.slug });
	if (!skill) {
		return { removed: false, path: null, error: `No skill named "${input.slug}" was found.` };
	}
	if (!skill.editable) {
		return {
			removed: false,
			path: skill.path,
			error: `"${skill.slug}" is not in one of Kanban's skill directories.`,
		};
	}
	const root = skill.scope === "project" ? roots.project : roots.global;
	const removed = await removeSkillDirectory(root, skill.slug, roots);
	return removed
		? { removed: true, path: skill.path }
		: { removed: false, path: skill.path, error: `${skill.path} could not be removed.` };
}
