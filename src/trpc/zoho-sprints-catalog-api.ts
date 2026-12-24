// Picker data for the Zoho Sprints mapping: teams, projects, sprints, members, items — and the
// mapping itself.
//
// Every listing answers an empty list instead of an error when the *prerequisite* is missing (no team
// chosen yet, no project mapped): a picker that has nothing to show is a normal state, not a failure.
// A real API failure does throw, because then the user has something to fix.
import type {
	ZohoOptionList,
	ZohoOptionListRequest,
	ZohoSprintsMapping,
	ZohoSprintsProjectMappingRequest,
	ZohoSprintsTaskItemRequest,
} from "../core/api-contract";
import {
	readZohoSprintsMapping,
	saveZohoProjectMapping,
	saveZohoTaskItem,
} from "../time-tracking/zoho-sprints/zoho-sprints-mappings";
import type { ZohoSprintsRuntimeOptions } from "../time-tracking/zoho-sprints/zoho-sprints-runtime";
import { createZohoSprintsRuntime } from "../time-tracking/zoho-sprints/zoho-sprints-runtime";

const EMPTY_LIST: ZohoOptionList = { options: [] };

export interface ZohoSprintsCatalogScope {
	workspaceId: string;
	workspacePath: string;
}

export interface ZohoSprintsCatalogApi {
	listTeams(): Promise<ZohoOptionList>;
	listProjects(): Promise<ZohoOptionList>;
	listUsers(scope: ZohoSprintsCatalogScope): Promise<ZohoOptionList>;
	listSprints(scope: ZohoSprintsCatalogScope): Promise<ZohoOptionList>;
	listItems(scope: ZohoSprintsCatalogScope, input: ZohoOptionListRequest): Promise<ZohoOptionList>;
	getMapping(scope: ZohoSprintsCatalogScope, taskId: string | null): Promise<ZohoSprintsMapping>;
	saveProjectMapping(
		scope: ZohoSprintsCatalogScope,
		input: ZohoSprintsProjectMappingRequest,
	): Promise<ZohoSprintsMapping>;
	saveTaskItem(scope: ZohoSprintsCatalogScope, input: ZohoSprintsTaskItemRequest): Promise<ZohoSprintsMapping>;
}

export function createZohoSprintsCatalogApi(options: ZohoSprintsRuntimeOptions = {}): ZohoSprintsCatalogApi {
	const runtime = createZohoSprintsRuntime(options);
	const projectMapping = (scope: ZohoSprintsCatalogScope) =>
		readZohoSprintsMapping(scope.workspaceId, null, runtime.mappingsPath);

	return {
		async listTeams() {
			return { options: await runtime.withClient((client) => client.listTeams()) };
		},

		async listProjects() {
			const teamId = runtime.settings().teamId;
			if (!teamId) {
				return EMPTY_LIST;
			}
			return { options: await runtime.withClient((client) => client.listProjects(teamId)) };
		},

		async listUsers(scope) {
			const mapping = projectMapping(scope);
			if (!mapping.projectId) {
				return EMPTY_LIST;
			}
			const options = await runtime.withClient((client, settings) =>
				client.listProjectUsers(settings.teamId ?? "", mapping.projectId ?? ""),
			);
			return { options };
		},

		async listSprints(scope) {
			const mapping = projectMapping(scope);
			if (!mapping.projectId) {
				return EMPTY_LIST;
			}
			const options = await runtime.withClient((client, settings) =>
				client.listSprints(settings.teamId ?? "", mapping.projectId ?? ""),
			);
			return { options };
		},

		async listItems(scope, input) {
			const mapping = projectMapping(scope);
			const sprintId = input.sprintId ?? mapping.sprintId;
			if (!mapping.projectId || !sprintId) {
				return EMPTY_LIST;
			}
			const options = await runtime.withClient((client, settings) =>
				client.listItems(settings.teamId ?? "", mapping.projectId ?? "", sprintId),
			);
			const search = input.search?.trim().toLowerCase() ?? "";
			if (search.length === 0) {
				return { options };
			}
			return {
				options: options.filter(
					(option) =>
						option.name.toLowerCase().includes(search) || (option.detail ?? "").toLowerCase().includes(search),
				),
			};
		},

		async getMapping(scope, taskId) {
			return readZohoSprintsMapping(scope.workspaceId, taskId, runtime.mappingsPath);
		},

		async saveProjectMapping(scope, input) {
			return await saveZohoProjectMapping(
				scope.workspaceId,
				{ projectId: input.projectId, projectName: input.projectName ?? null },
				runtime.mappingsPath,
			);
		},

		async saveTaskItem(scope, input) {
			return await saveZohoTaskItem(
				scope.workspaceId,
				input.taskId,
				{
					itemId: input.itemId,
					itemName: input.itemName ?? null,
					itemNo: input.itemNo ?? null,
					sprintId: input.sprintId ?? null,
				},
				runtime.mappingsPath,
			);
		},
	};
}
