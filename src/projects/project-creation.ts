// Guards for creating a project Kanban owns.
//
// Three failures found in the field, each of which the CLI alone cannot prevent:
//   * a folder that is not a git repository cannot be registered (`projects.add` requires one), so
//     the agent must not invent a `mkdir`/`git init` sequence and hope;
//   * a folder inside an existing repository resolves (`git rev-parse --show-toplevel`) to the
//     *outer* checkout, so a "new project" there would silently re-register the parent;
//   * Kanban's own worktrees and state directory are rebuilt and deleted, so a project entry there
//     keeps reappearing.
//
// The new-projects location is enforced here too, in both places that create: the CLI resolves a
// bare project name against it, and the runtime refuses a path outside it.
import { mkdir } from "node:fs/promises";
import { homedir } from "node:os";
import { resolve } from "node:path";

import { getRuntimeHomePath } from "../state/workspace-state";
import { isKanbanWorktreePath } from "../workspace/kanban-worktree-roots";
import { isPathWithinRoot } from "../workspace/path-sandbox";
import { resolveProjectInputPath } from "./project-path";

export type ProjectCreateResolution = { ok: true; path: string } | { ok: false; error: string };

export interface ProjectCreateTargetInput {
	/** What the user or agent typed: a bare project name, or a path. */
	argument: string;
	/** Directory a relative path is resolved against (the caller's cwd). */
	cwd: string;
	/** Configured new-projects location, or null when it was never set. */
	root: string | null;
	/** Registered project checkouts. Supplied by the runtime; the CLI leaves it empty. */
	registeredProjectPaths?: string[];
}

export interface ProjectCreatePathValidationInput {
	targetPath: string;
	root: string | null;
	registeredProjectPaths?: string[];
}

const BARE_NAME_PATTERN = /^[A-Za-z0-9._-]+$/;
const NEW_PROJECTS_SETTING_HINT = "Settings \u2192 General \u2192 New projects";

function looksLikePath(value: string): boolean {
	return (
		value.includes("/") ||
		value.includes("\\") ||
		value === "." ||
		value === ".." ||
		value === "~" ||
		value.startsWith("~/") ||
		value.startsWith("~\\")
	);
}

function invalidName(argument: string): ProjectCreateResolution {
	return {
		ok: false,
		error: `"${argument}" is not a valid project name. Use letters, digits, dots, dashes or underscores, or pass a path.`,
	};
}

/**
 * Refuses a path that must never become a project, and enforces the configured new-projects
 * location. Every check names what is wrong, because this is the error an agent acts on next.
 */
export function validateProjectCreatePath(input: ProjectCreatePathValidationInput): ProjectCreateResolution {
	const targetPath = resolve(input.targetPath);
	const normalizedTarget = resolve(targetPath);
	const homePath = resolve(homedir());
	const filesystemRoot = resolve("/");

	if (normalizedTarget === filesystemRoot) {
		return { ok: false, error: `Refusing to create a project at ${normalizedTarget}: that is the filesystem root.` };
	}
	if (normalizedTarget === homePath) {
		return {
			ok: false,
			error: `Refusing to create a project at ${normalizedTarget}: that is the home directory. Pass a project name or a subfolder.`,
		};
	}
	if (isPathWithinRoot(getRuntimeHomePath(), normalizedTarget)) {
		return {
			ok: false,
			error: `Refusing to create a project inside Kanban's own state directory (${getRuntimeHomePath()}).`,
		};
	}
	if (isKanbanWorktreePath(normalizedTarget)) {
		return {
			ok: false,
			error: "Refusing to create a project inside a Kanban worktree: Kanban rebuilds and deletes those directories.",
		};
	}
	for (const projectPath of input.registeredProjectPaths ?? []) {
		const resolvedProjectPath = resolve(projectPath);
		if (resolvedProjectPath === normalizedTarget) {
			// Registering the same checkout again is idempotent; it is not a creation.
			continue;
		}
		if (isPathWithinRoot(resolvedProjectPath, normalizedTarget)) {
			return {
				ok: false,
				error: `${normalizedTarget} is inside the existing project ${resolvedProjectPath}. Create the new project outside an existing checkout; a submodule belongs to the project that owns it.`,
			};
		}
	}

	if (input.root) {
		const root = resolve(input.root);
		if (normalizedTarget === root) {
			return {
				ok: false,
				error: `${root} is the new-projects location itself, not a project folder. Pass a project name or a subfolder.`,
			};
		}
		if (!isPathWithinRoot(root, normalizedTarget)) {
			return {
				ok: false,
				error: `New projects must be created under ${root} (${NEW_PROJECTS_SETTING_HINT}). ${normalizedTarget} is outside it.`,
			};
		}
	}

	return { ok: true, path: normalizedTarget };
}

/** Resolves what the caller typed into the absolute path a project will be created at. */
export function resolveProjectCreateTarget(input: ProjectCreateTargetInput): ProjectCreateResolution {
	const argument = input.argument.trim();
	if (!argument) {
		return { ok: false, error: "Usage: kanban project create <name|path>" };
	}

	let targetPath: string;
	if (!looksLikePath(argument)) {
		if (!BARE_NAME_PATTERN.test(argument)) {
			return invalidName(argument);
		}
		if (!input.root) {
			return {
				ok: false,
				error: `No new-projects location is configured, so "${argument}" cannot be resolved. Pass an absolute path, or set one in ${NEW_PROJECTS_SETTING_HINT}.`,
			};
		}
		targetPath = resolve(input.root, argument);
	} else {
		targetPath = resolveProjectInputPath(argument, input.cwd);
	}

	return validateProjectCreatePath({
		targetPath,
		root: input.root,
		registeredProjectPaths: input.registeredProjectPaths,
	});
}

/** Creates the project folder (and any missing parent) when it is not there yet. */
export async function ensureProjectDirectory(projectPath: string): Promise<void> {
	await mkdir(projectPath, { recursive: true });
}
