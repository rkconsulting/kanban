// Which Zoho project and item a Kanban project and task log their hours against.
//
// Machine-local (`~/.cline/kanban/zoho-sprints-mappings.json`), keyed by workspace id: the relation
// describes this install's Zoho account, not the repository. It deliberately does not live in
// `<repo>/.kanban/config.json` — a dirty file in the checkout blocks base-branch fast-forwards, and
// a mapping is not something a clone needs to carry.
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { z } from "zod";

import type { ZohoSprintsMapping } from "../../core/api-contract";
import { lockedFileSystem } from "../../fs/locked-file-system";

const taskItemSchema = z.object({
	itemId: z.string(),
	itemName: z.string().nullable().default(null),
	itemNo: z.string().nullable().default(null),
	sprintId: z.string().nullable().default(null),
});

const projectMappingSchema = z.object({
	projectId: z.string().nullable().default(null),
	projectName: z.string().nullable().default(null),
	/** Zoho item per Kanban task id. */
	items: z.record(z.string(), taskItemSchema).default({}),
});

const mappingsFileSchema = z.object({
	version: z.literal(1).default(1),
	projects: z.record(z.string(), projectMappingSchema).default({}),
});

type MappingsFile = z.infer<typeof mappingsFileSchema>;

export const EMPTY_ZOHO_MAPPING: ZohoSprintsMapping = {
	projectId: null,
	projectName: null,
	itemId: null,
	itemName: null,
	itemNo: null,
	sprintId: null,
};

export function resolveZohoSprintsMappingsPath(): string {
	const configured = process.env.KANBAN_ZOHO_SPRINTS_MAPPINGS_PATH?.trim();
	if (configured) {
		return resolve(configured);
	}
	return join(homedir(), ".cline", "kanban", "zoho-sprints-mappings.json");
}

export function loadZohoSprintsMappings(path = resolveZohoSprintsMappingsPath()): MappingsFile {
	if (!existsSync(path)) {
		return { version: 1, projects: {} };
	}
	try {
		const parsed = mappingsFileSchema.safeParse(JSON.parse(readFileSync(path, "utf8")));
		return parsed.success ? parsed.data : { version: 1, projects: {} };
	} catch {
		// A corrupt mapping file means "map it again", never a broken publish path.
		return { version: 1, projects: {} };
	}
}

/** The project *and* — when one is chosen — the item this task's hours belong to. */
export function readZohoSprintsMapping(
	workspaceId: string,
	taskId: string | null,
	path = resolveZohoSprintsMappingsPath(),
): ZohoSprintsMapping {
	const project = loadZohoSprintsMappings(path).projects[workspaceId];
	if (!project) {
		return { ...EMPTY_ZOHO_MAPPING };
	}
	const item = taskId ? project.items[taskId] : undefined;
	return {
		projectId: project.projectId,
		projectName: project.projectName,
		itemId: item?.itemId ?? null,
		itemName: item?.itemName ?? null,
		itemNo: item?.itemNo ?? null,
		sprintId: item?.sprintId ?? null,
	};
}

type ProjectMapping = z.infer<typeof projectMappingSchema>;

async function mutateMappings(
	workspaceId: string,
	mutate: (project: ProjectMapping) => ProjectMapping,
	path: string,
): Promise<ProjectMapping> {
	const file = loadZohoSprintsMappings(path);
	const next = mutate(file.projects[workspaceId] ?? { projectId: null, projectName: null, items: {} });
	file.projects[workspaceId] = next;
	await lockedFileSystem.writeJsonFileAtomic(path, file);
	return next;
}

export async function saveZohoProjectMapping(
	workspaceId: string,
	input: { projectId: string | null; projectName?: string | null },
	path = resolveZohoSprintsMappingsPath(),
): Promise<ZohoSprintsMapping> {
	const project = await mutateMappings(
		workspaceId,
		(current) => ({
			projectId: input.projectId,
			projectName: input.projectName ?? null,
			// Switching project drops the items: an item id belongs to exactly one Zoho project, so
			// keeping it would point the next publish at an id the new project cannot resolve.
			items: current.projectId === input.projectId ? current.items : {},
		}),
		path,
	);
	return { ...EMPTY_ZOHO_MAPPING, projectId: project.projectId, projectName: project.projectName };
}

export async function saveZohoTaskItem(
	workspaceId: string,
	taskId: string,
	input: { itemId: string | null; itemName?: string | null; itemNo?: string | null; sprintId?: string | null },
	path = resolveZohoSprintsMappingsPath(),
): Promise<ZohoSprintsMapping> {
	const project = await mutateMappings(
		workspaceId,
		(current) => {
			const items = { ...current.items };
			if (input.itemId === null) {
				delete items[taskId];
			} else {
				items[taskId] = {
					itemId: input.itemId,
					itemName: input.itemName ?? null,
					itemNo: input.itemNo ?? null,
					sprintId: input.sprintId ?? null,
				};
			}
			return { ...current, items };
		},
		path,
	);
	const item = project.items[taskId];
	return {
		projectId: project.projectId,
		projectName: project.projectName,
		itemId: item?.itemId ?? null,
		itemName: item?.itemName ?? null,
		itemNo: item?.itemNo ?? null,
		sprintId: item?.sprintId ?? null,
	};
}
