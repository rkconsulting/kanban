// Where a skill lives, derived from the SDK's own skills search list.
//
// The Cline SDK discovers skills from a fixed list of directories
// (`resolveSkillsConfigSearchPaths`), and a skill is only usable by the agent if it sits in
// one of them. Kanban therefore never invents a directory: it picks two members of that list
// to write to (the project's `.clinerules/skills` and the machine's `~/.cline/skills`) and
// reports every other member as read-only. `skill-paths.test.ts` pins that both writable
// roots really are members, so an SDK change fails loudly instead of orphaning every skill.
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

/** The one file name the agent runtime looks for inside a skill directory. */
export const SKILL_FILE_NAME = "SKILL.md";

/** Project-local skills live beside the repository's rules and workflows. */
export const PROJECT_SKILLS_SEGMENTS = [".clinerules", "skills"] as const;

export type SkillScope = "project" | "global" | "other";

export interface SkillRoots {
	/** `<repo>/.clinerules/skills` — committed with the project. */
	project: string;
	/** `~/.cline/skills` — machine-local, never committed. */
	global: string;
	/** Every directory the agent runtime scans, in its own precedence order. */
	searchPaths: string[];
}

function isInside(parent: string, candidate: string): boolean {
	const relativePath = relative(resolve(parent), resolve(candidate));
	return relativePath === "" || (!relativePath.startsWith("..") && !isAbsolute(relativePath));
}

/** `~/Documents/Cline/skills` is the desktop app's directory, which Kanban does not own. */
function isDocumentsClineDir(path: string): boolean {
	const parent = dirname(path);
	return basename(parent) === "Cline" && basename(dirname(parent)) === "Documents";
}

/**
 * The global root is the first search directory that is neither inside the repository nor the
 * Cline desktop app's folder — i.e. `<CLINE_DIR>/skills`. Deriving it from the list (instead of
 * joining `os.homedir()`) keeps it correct when `CLINE_DIR` or `HOME` is overridden, and it is
 * a member of the list by construction, which is the property that makes a written skill loadable.
 */
function resolveGlobalRoot(repoPath: string, searchPaths: readonly string[]): string | null {
	for (const searchPath of searchPaths) {
		if (isInside(repoPath, searchPath) || isDocumentsClineDir(searchPath)) {
			continue;
		}
		return searchPath;
	}
	return null;
}

/** Both writable roots, or `null` when the SDK's list has no global Cline directory. */
export function resolveSkillRoots(input: { repoPath: string; searchPaths: readonly string[] }): SkillRoots | null {
	const project = join(input.repoPath, ...PROJECT_SKILLS_SEGMENTS);
	const global = resolveGlobalRoot(input.repoPath, input.searchPaths);
	if (!global) {
		return null;
	}
	return { project, global, searchPaths: [...input.searchPaths] };
}

/**
 * Agent Skills naming rules: 1-64 chars of `a-z`, `0-9` and `-`, no leading, trailing or
 * doubled hyphen. The name is also the directory name, which is why a rename is a move.
 */
export function normalizeSkillSlug(input: string): string {
	return input
		.trim()
		.toLowerCase()
		.replace(/[^a-z0-9]+/gu, "-")
		.replace(/-{2,}/gu, "-")
		.replace(/^-+|-+$/gu, "")
		.slice(0, 64)
		.replace(/-+$/u, "");
}

export function validateSkillSlug(slug: string): string | null {
	if (!slug) {
		return "A skill needs a name (lowercase letters, numbers and hyphens).";
	}
	if (slug.length > 64) {
		return "A skill name may be at most 64 characters.";
	}
	if (!/^[a-z0-9-]+$/u.test(slug)) {
		return "A skill name may only contain lowercase letters, numbers and hyphens.";
	}
	if (slug.startsWith("-") || slug.endsWith("-")) {
		return "A skill name may not start or end with a hyphen.";
	}
	if (slug.includes("--")) {
		return "A skill name may not contain two hyphens in a row.";
	}
	return null;
}

export function skillFilePath(root: string, slug: string): string {
	return join(root, slug, SKILL_FILE_NAME);
}

export function skillDirectoryPath(root: string, slug: string): string {
	return join(root, slug);
}

/** Which of the two writable roots (if either) a discovered `SKILL.md` belongs to. */
export function classifySkillPath(path: string, roots: SkillRoots): SkillScope {
	const resolved = resolve(path);
	for (const [scope, root] of [
		["project", roots.project],
		["global", roots.global],
	] as const) {
		if (resolved === resolve(root) || resolved.startsWith(`${resolve(root)}${sep}`)) {
			return scope;
		}
	}
	return "other";
}

/** The slug a `SKILL.md` path implies, i.e. its directory name. */
export function skillSlugFromPath(path: string): string {
	return basename(dirname(resolve(path)));
}

/** Guards every write and delete: only `<root>/<slug>/SKILL.md` is Kanban's to touch. */
export function isManagedSkillFile(path: string, roots: SkillRoots): boolean {
	const resolved = resolve(path);
	if (basename(resolved) !== SKILL_FILE_NAME) {
		return false;
	}
	return classifySkillPath(resolved, roots) !== "other";
}
