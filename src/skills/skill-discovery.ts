// Filesystem discovery for skills, mirroring what the agent runtime scans.
//
// The Cline SDK looks inside each skills directory for a `SKILL.md` file that is either
// directly in the directory or one level down (`<dir>/<slug>/SKILL.md`), and it accepts no
// other file name. Mirroring that here (instead of re-deriving a layout) is what keeps the
// picker's list identical to what `/slug` and the `skills` tool can actually reach; the
// fixture test in `cline-skills.test.ts` asserts the two agree.
import type { Dirent } from "node:fs";
import { readdir, stat } from "node:fs/promises";

import { isMissingFileError } from "../fs/fs-errors";
import { SKILL_FILE_NAME, skillFilePath, skillSlugFromPath } from "../skills/skill-paths";

export interface DiscoveredSkillFile {
	filePath: string;
	/** Directory name, which is the skill's writable identity. */
	slug: string;
}

async function pathExists(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isFile();
	} catch (error) {
		if (isMissingFileError(error)) {
			return false;
		}
		throw error;
	}
}

/**
 * Every `SKILL.md` reachable from the search paths, in the runtime's precedence order.
 * Duplicates (same slug found earlier in the list) are dropped, so a project skill shadows a
 * global one with the same name — the Agent Skills convention.
 */
export async function discoverSkillFiles(searchPaths: readonly string[]): Promise<DiscoveredSkillFile[]> {
	const seen = new Set<string>();
	const found: DiscoveredSkillFile[] = [];
	for (const directory of searchPaths) {
		let entries: Dirent[];
		try {
			entries = await readdir(directory, { withFileTypes: true });
		} catch (error) {
			if (isMissingFileError(error)) {
				continue;
			}
			throw error;
		}
		for (const entry of entries) {
			const candidate = entry.isFile()
				? entry.name === SKILL_FILE_NAME
					? { filePath: `${directory}/${entry.name}`, slug: skillSlugFromPath(directory) }
					: null
				: entry.isDirectory()
					? { filePath: skillFilePath(directory, entry.name), slug: entry.name }
					: null;
			if (!candidate || seen.has(candidate.slug)) {
				continue;
			}
			if (!(await pathExists(candidate.filePath))) {
				continue;
			}
			seen.add(candidate.slug);
			found.push({ filePath: candidate.filePath, slug: candidate.slug });
		}
	}
	return found;
}
