// Project-level declarations of repositories that belong with this one.
//
// Stored in `<repo>/.kanban/config.json` as `linkedProjects`, which is *committed*: the
// set of related repositories is a property of the project, shared by everyone who opens
// it. Which of those a given task may actually use is a per-task opt-in (see
// `linked-checkout-optins.ts`) — declaring a repository never grants access by itself.
import { isAbsolute, resolve } from "node:path";

import { readProjectConfig, updateProjectConfig } from "../config/project-config";
import { isKanbanWorktreePath } from "./kanban-worktree-roots";
import { MAX_LINKED_CHECKOUT_LABEL_LENGTH, normalizeLinkedCheckoutLabel } from "./linked-checkout-paths";

export const LINKED_PROJECTS_CONFIG_KEY = "linkedProjects";
export const MAX_LINKED_PROJECTS = 8;

/** A declaration resolved against the declaring repository. */
export interface LinkedProjectDeclaration {
	label: string;
	/** Absolute path of the linked repository's main checkout. */
	repoPath: string;
	/** Base ref to start a granted checkout from; empty means "resolve at materialise time". */
	baseRef: string;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
	return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function resolveDeclaredRepoPath(repoRoot: string, rawPath: string): string | null {
	const candidate = rawPath.trim();
	if (!candidate) {
		return null;
	}
	const absolute = isAbsolute(candidate) ? resolve(candidate) : resolve(repoRoot, candidate);
	if (absolute === resolve(repoRoot)) {
		return null;
	}
	// A Kanban worktree is disposable Kanban-owned scratch space, never a linked project.
	if (isKanbanWorktreePath(absolute)) {
		return null;
	}
	return absolute;
}

/** Sanitizes an untrusted `linkedProjects` value from `.kanban/config.json`. */
export function normalizeLinkedProjectDeclarations(raw: unknown, repoRoot: string): LinkedProjectDeclaration[] {
	if (!Array.isArray(raw)) {
		return [];
	}
	const declarations: LinkedProjectDeclaration[] = [];
	const seenLabels = new Set<string>();
	const seenPaths = new Set<string>();
	for (const entry of raw) {
		if (declarations.length >= MAX_LINKED_PROJECTS) {
			break;
		}
		if (!isPlainRecord(entry)) {
			continue;
		}
		const label = normalizeLinkedCheckoutLabel(typeof entry.label === "string" ? entry.label : "");
		const repoPath = resolveDeclaredRepoPath(repoRoot, typeof entry.path === "string" ? entry.path : "");
		if (!label || !repoPath || seenLabels.has(label) || seenPaths.has(repoPath)) {
			continue;
		}
		seenLabels.add(label);
		seenPaths.add(repoPath);
		declarations.push({
			label,
			repoPath,
			baseRef: typeof entry.baseRef === "string" ? entry.baseRef.trim() : "",
		});
	}
	return declarations;
}

export async function loadLinkedProjectDeclarations(repoRoot: string): Promise<LinkedProjectDeclaration[]> {
	const config = await readProjectConfig(repoRoot);
	return normalizeLinkedProjectDeclarations(config[LINKED_PROJECTS_CONFIG_KEY], repoRoot);
}

/**
 * Persist declarations as `{ label, path, baseRef? }`, keeping the path relative when the
 * caller supplied one so a committed config stays machine-independent.
 */
export async function saveLinkedProjectDeclarations(
	repoRoot: string,
	entries: Array<{ label: string; path: string; baseRef?: string }>,
): Promise<LinkedProjectDeclaration[]> {
	const stored = entries.slice(0, MAX_LINKED_PROJECTS).map((entry) => {
		const label = normalizeLinkedCheckoutLabel(entry.label);
		if (!label || label.length > MAX_LINKED_CHECKOUT_LABEL_LENGTH) {
			throw new Error(`Invalid linked project label "${entry.label}".`);
		}
		const path = entry.path.trim();
		if (!path) {
			throw new Error(`Linked project "${label}" needs a repository path.`);
		}
		const baseRef = entry.baseRef?.trim() ?? "";
		return baseRef ? { label, path, baseRef } : { label, path };
	});
	await updateProjectConfig(repoRoot, {
		[LINKED_PROJECTS_CONFIG_KEY]: stored.length > 0 ? stored : null,
	});
	return normalizeLinkedProjectDeclarations(stored, repoRoot);
}
