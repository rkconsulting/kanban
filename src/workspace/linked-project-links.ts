// Links between registered Kanban projects, stored machine-locally.
//
// A link says "these two projects belong together", which is what lets a task in one of
// them be granted a checkout of the other. It describes *this Kanban install*, not the
// project's source, so it lives outside the repository (like the project index and global
// memory) instead of in a committed config file: nothing about it belongs in a clone, and a
// dirty config file would block base-branch fast-forwards.
//
// The record holds only `{ label, projectId }`. Project identity (name, path) is derived
// from the live index at read time, so a link follows a repository that moves — and a link
// whose project was unregistered resolves as `missing` instead of pointing at a stale path.
import { readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";

import { lockedFileSystem } from "../fs/locked-file-system";
import { listWorkspaceIndexEntries } from "../state/workspace-state";
import { MAX_LINKED_CHECKOUT_LABEL_LENGTH, normalizeLinkedCheckoutLabel } from "./linked-checkout-paths";
import {
	DEFAULT_LINKED_PROJECT_HANDOFF_SETTINGS,
	type LinkedProjectHandoffSettings,
	normalizeLinkedProjectHandoffSettings,
	readLinkedProjectHandoffSettingsAtPath,
} from "./linked-project-handoff-settings";
import { KANBAN_RUNTIME_HOME_DIR_NAME } from "./task-worktree-path";

const LINKED_PROJECT_LINKS_DIR_NAME = "project-links";
const LINKED_PROJECT_LINKS_FILE_SUFFIX = ".json";
export const MAX_LINKED_PROJECTS = 8;

// The handoff policy that lives in this file is defined in its own module; re-exported here so a
// caller has one import for "this project's machine-local settings".
export {
	DEFAULT_HANDOFF_AUTO_START,
	DEFAULT_HANDOFF_MAX_TASKS_PER_CALL,
	DEFAULT_LINKED_PROJECT_HANDOFF_SETTINGS,
	type LinkedProjectHandoffSettings,
	MAX_HANDOFF_MAX_TASKS_PER_CALL,
	MIN_HANDOFF_MAX_TASKS_PER_CALL,
	normalizeLinkedProjectHandoffSettings,
} from "./linked-project-handoff-settings";

/** What the store persists: a label plus the linked project's derived id. */
export interface LinkedProjectLinkRecord {
	label: string;
	projectId: string;
}

/** A stored link joined with the live index. `missing` means the project is not registered. */
export interface ResolvedLinkedProjectLink {
	label: string;
	projectId: string;
	projectName: string;
	/** Empty when the linked project is not registered any more. */
	projectPath: string;
	missing: boolean;
}

interface LinkedProjectLinksFile {
	workspaceId: string;
	links: LinkedProjectLinkRecord[];
	/** Absent in files written before the handoff settings existed; read as the defaults. */
	handoff?: LinkedProjectHandoffSettings;
	savedAt: number;
}

const WORKSPACE_ID_INVALID = /[^A-Za-z0-9._-]+/gu;

function normalizeWorkspaceId(workspaceId: string): string {
	const normalized = workspaceId.trim().replace(WORKSPACE_ID_INVALID, "");
	if (!normalized || normalized === "." || normalized === "..") {
		throw new Error(`Invalid workspace id "${workspaceId}".`);
	}
	return normalized;
}

export function getLinkedProjectLinksStoreDirPath(): string {
	const configured = process.env.KANBAN_PROJECT_LINKS_STORE_DIR?.trim();
	if (configured) {
		return resolve(configured);
	}
	return join(homedir(), KANBAN_RUNTIME_HOME_DIR_NAME, LINKED_PROJECT_LINKS_DIR_NAME);
}

export function getLinkedProjectLinksPath(workspaceId: string): string {
	return join(
		getLinkedProjectLinksStoreDirPath(),
		`${normalizeWorkspaceId(workspaceId)}${LINKED_PROJECT_LINKS_FILE_SUFFIX}`,
	);
}

/** Sanitizes an untrusted link list: slugged labels, deduped by label and by project. */
export function normalizeLinkedProjectLinks(raw: unknown): LinkedProjectLinkRecord[] {
	if (!Array.isArray(raw)) {
		return [];
	}
	const links: LinkedProjectLinkRecord[] = [];
	const seenLabels = new Set<string>();
	const seenProjects = new Set<string>();
	for (const entry of raw) {
		if (links.length >= MAX_LINKED_PROJECTS) {
			break;
		}
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
			continue;
		}
		const record = entry as Record<string, unknown>;
		const label = normalizeLinkedCheckoutLabel(typeof record.label === "string" ? record.label : "");
		const projectId = typeof record.projectId === "string" ? record.projectId.trim() : "";
		if (!label || label.length > MAX_LINKED_CHECKOUT_LABEL_LENGTH || !projectId) {
			continue;
		}
		if (seenLabels.has(label) || seenProjects.has(projectId)) {
			continue;
		}
		seenLabels.add(label);
		seenProjects.add(projectId);
		links.push({ label, projectId });
	}
	return links;
}

/** A default label from a project name, so a link needs no separate naming step. */
export function deriveLinkedProjectLabel(projectName: string): string | null {
	return normalizeLinkedCheckoutLabel(projectName);
}

function parseLinksFile(value: unknown): LinkedProjectLinkRecord[] {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return [];
	}
	return normalizeLinkedProjectLinks((value as Record<string, unknown>).links);
}

/** Stored links for one project. Unreadable or malformed state reads as "nothing linked". */
export async function readLinkedProjectLinks(workspaceId: string): Promise<LinkedProjectLinkRecord[]> {
	try {
		const raw = await readFile(getLinkedProjectLinksPath(workspaceId), "utf8");
		return parseLinksFile(JSON.parse(raw));
	} catch {
		return [];
	}
}

/** This project's handoff policy. A missing or unreadable file reads as the defaults. */
export async function readLinkedProjectHandoffSettings(workspaceId: string): Promise<LinkedProjectHandoffSettings> {
	return await readLinkedProjectHandoffSettingsAtPath(getLinkedProjectLinksPath(workspaceId));
}

/**
 * Write this project's links and handoff policy together.
 *
 * One file and one write keep the dialog's single Save honest: it must not be possible to save
 * the links and silently leave an older policy behind.
 */
export async function writeLinkedProjectLinks(
	workspaceId: string,
	raw: unknown,
	handoff?: unknown,
): Promise<LinkedProjectLinkRecord[]> {
	const normalizedWorkspaceId = normalizeWorkspaceId(workspaceId);
	const links = normalizeLinkedProjectLinks(raw);
	const settings =
		handoff === undefined
			? await readLinkedProjectHandoffSettings(normalizedWorkspaceId)
			: normalizeLinkedProjectHandoffSettings(handoff);
	await lockedFileSystem.writeJsonFileAtomic(
		getLinkedProjectLinksPath(normalizedWorkspaceId),
		{
			workspaceId: normalizedWorkspaceId,
			links,
			handoff: settings,
			savedAt: Date.now(),
		} satisfies LinkedProjectLinksFile,
		{ lock: null },
	);
	return links;
}

/** Removing a project also removes the links it owned. Links *to* it resolve as `missing`. */
export async function deleteLinkedProjectLinks(workspaceId: string): Promise<void> {
	await rm(getLinkedProjectLinksPath(workspaceId), { force: true });
}

async function findIndexEntryByPath(repoPath: string) {
	const candidate = resolve(repoPath);
	const entries = await listWorkspaceIndexEntries();
	return entries.find((entry) => resolve(entry.repoPath) === candidate) ?? null;
}

/** The workspace id of a registered project, or `null` when this path is not a project. */
export async function findWorkspaceIdForRepoPath(repoPath: string): Promise<string | null> {
	try {
		return (await findIndexEntryByPath(repoPath))?.workspaceId ?? null;
	} catch {
		return null;
	}
}

/** Stored links joined with the live index, so paths are never stale. */
export async function resolveLinkedProjectLinks(workspaceId: string): Promise<ResolvedLinkedProjectLink[]> {
	const [records, entries] = await Promise.all([readLinkedProjectLinks(workspaceId), listWorkspaceIndexEntries()]);
	const byId = new Map(entries.map((entry) => [entry.workspaceId, entry] as const));
	return records.map((record) => {
		const entry = byId.get(record.projectId);
		return {
			label: record.label,
			projectId: record.projectId,
			projectName: entry ? basename(entry.repoPath) : record.label,
			projectPath: entry?.repoPath ?? "",
			missing: !entry,
		};
	});
}

/** A registered project as the link builder needs it (id plus derived path). */
export interface RegisteredProjectRef {
	workspaceId: string;
	repoPath: string;
}

/**
 * Turn a requested `{ projectId, label? }` list into storable links.
 *
 * Only registered projects can be linked (the user picks from the project list), a project
 * cannot link to itself, and labels are made unique here rather than silently dropped by the
 * normalizer — two folders named `mcp` must both survive.
 */
export function buildLinkedProjectLinks(options: {
	selfWorkspaceId: string;
	registered: RegisteredProjectRef[];
	requested: Array<{ projectId: string; label?: string }>;
}): LinkedProjectLinkRecord[] {
	const byId = new Map(options.registered.map((entry) => [entry.workspaceId, entry] as const));
	const links: LinkedProjectLinkRecord[] = [];
	const usedLabels = new Set<string>();
	for (const request of options.requested) {
		if (links.length >= MAX_LINKED_PROJECTS) {
			break;
		}
		const project = byId.get(request.projectId.trim());
		if (!project) {
			throw new Error(`Unknown project id "${request.projectId}". Only registered projects can be linked.`);
		}
		if (project.workspaceId === options.selfWorkspaceId) {
			throw new Error("A project cannot be linked to itself.");
		}
		if (links.some((link) => link.projectId === project.workspaceId)) {
			continue;
		}
		const baseLabel = normalizeLinkedCheckoutLabel(request.label ?? basename(project.repoPath));
		if (!baseLabel) {
			throw new Error(`Could not derive a usable label for "${project.repoPath}".`);
		}
		let label = baseLabel;
		for (let suffix = 2; usedLabels.has(label); suffix += 1) {
			label = `${baseLabel}-${suffix}`;
		}
		if (label.length > MAX_LINKED_CHECKOUT_LABEL_LENGTH) {
			throw new Error(`Label for "${project.repoPath}" is too long.`);
		}
		usedLabels.add(label);
		links.push({ label, projectId: project.workspaceId });
	}
	return links;
}

/**
 * Links of the project whose main checkout is `repoRoot`.
 *
 * A path Kanban does not know is not a project, so it has no links — that keeps an agent's
 * `kanban …` run from a random directory from inventing a relation.
 */
export async function loadLinkedProjectLinks(repoRoot: string): Promise<ResolvedLinkedProjectLink[]> {
	const workspaceId = await findWorkspaceIdForRepoPath(repoRoot);
	if (!workspaceId) {
		return [];
	}
	return await resolveLinkedProjectLinks(workspaceId);
}

/** Handoff policy of the project whose main checkout is `repoRoot`; defaults when unknown. */
export async function loadLinkedProjectHandoffSettingsForRepo(repoRoot: string): Promise<LinkedProjectHandoffSettings> {
	const workspaceId = await findWorkspaceIdForRepoPath(repoRoot);
	if (!workspaceId) {
		return DEFAULT_LINKED_PROJECT_HANDOFF_SETTINGS;
	}
	return await readLinkedProjectHandoffSettings(workspaceId);
}
