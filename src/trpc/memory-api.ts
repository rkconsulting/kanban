// Runtime-facing handlers for repo-local project memory and the background
// consolidation/compaction jobs. Mirrors hooks-api/projects-api so runtime-api
// stays a coordinator rather than growing a memory subsystem inside it.
import { createClineProviderService } from "../cline-sdk/cline-provider-service";
import type {
	RuntimeProjectMemoryJobResponse,
	RuntimeProjectMemoryPrompts,
	RuntimeProjectMemoryPromptsSaveRequest,
	RuntimeProjectMemoryResponse,
	RuntimeProjectMemorySaveRequest,
	RuntimeProjectMemorySettingsSaveRequest,
} from "../core/api-contract";
import {
	compactProjectMemory,
	consolidateProjectMemory,
	getProjectMemoryJobState,
	type ProjectMemoryJobDeps,
	type ProjectMemoryJobResult,
} from "../memory/project-memory-consolidation";
import { getProjectMemoryPath } from "../memory/project-memory-paths";
import { DEFAULT_MEMORY_COMPACTION_PROMPT, DEFAULT_MEMORY_CREATION_PROMPT } from "../memory/project-memory-settings";
import {
	getProjectMemorySize,
	loadGlobalMemoryPrompts,
	loadProjectMemoryContent,
	loadProjectMemoryOverrides,
	resolveEffectiveProjectMemorySettings,
	saveGlobalMemoryPrompts,
	saveProjectMemoryContent,
	saveProjectMemoryOverrides,
} from "../memory/project-memory-store";
import type { RuntimeTrpcContext, RuntimeTrpcWorkspaceScope } from "./app-router";

export interface CreateMemoryApiDependencies {
	resolveLaunchConfig?: ProjectMemoryJobDeps["resolveLaunchConfig"];
	runCompletion?: ProjectMemoryJobDeps["runCompletion"];
}

let cachedLaunchConfigResolver: ProjectMemoryJobDeps["resolveLaunchConfig"] | null = null;

function defaultResolveLaunchConfig(): ReturnType<NonNullable<ProjectMemoryJobDeps["resolveLaunchConfig"]>> {
	if (!cachedLaunchConfigResolver) {
		const providerService = createClineProviderService();
		cachedLaunchConfigResolver = async () => await providerService.resolveLaunchConfig();
	}
	return cachedLaunchConfigResolver();
}

export function createMemoryApi(deps: CreateMemoryApiDependencies = {}): RuntimeTrpcContext["memoryApi"] {
	const jobDeps: ProjectMemoryJobDeps = {
		resolveLaunchConfig: deps.resolveLaunchConfig ?? defaultResolveLaunchConfig,
		runCompletion: deps.runCompletion,
	};

	const buildResponse = async (scope: RuntimeTrpcWorkspaceScope): Promise<RuntimeProjectMemoryResponse> => {
		const [content, size, settings] = await Promise.all([
			loadProjectMemoryContent(scope.workspacePath),
			getProjectMemorySize(scope.workspacePath),
			resolveEffectiveProjectMemorySettings(scope.workspacePath),
		]);
		return {
			workspaceId: scope.workspaceId,
			path: getProjectMemoryPath(scope.workspacePath),
			exists: content.trim().length > 0,
			content,
			size,
			settings,
			job: getProjectMemoryJobState(scope.workspaceId),
		};
	};

	return {
		getProjectMemory: async (scope) => await buildResponse(scope),
		saveProjectMemory: async (scope, input: RuntimeProjectMemorySaveRequest) =>
			await saveAndBuild(scope, input.content, buildResponse),
		appendProjectMemory: async (scope, text: string) => {
			const existing = await loadProjectMemoryContent(scope.workspacePath);
			const trimmed = text.trim();
			const next = [existing.trimEnd(), trimmed.length > 0 ? `- ${trimmed}` : ""].filter(Boolean).join("\n");
			return await saveAndBuild(scope, next, buildResponse);
		},
		saveProjectMemorySettings: async (scope, input: RuntimeProjectMemorySettingsSaveRequest) => {
			const existing = await loadProjectMemoryOverrides(scope.workspacePath);
			await saveProjectMemoryOverrides(scope.workspacePath, {
				...existing,
				...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
				...(input.consolidationEnabled !== undefined ? { consolidationEnabled: input.consolidationEnabled } : {}),
				...(input.compactionEnabled !== undefined ? { compactionEnabled: input.compactionEnabled } : {}),
				...(input.maxBytes !== undefined ? { maxBytes: input.maxBytes } : {}),
			});
			return await buildResponse(scope);
		},
		getProjectMemoryPrompts: async () => await buildPromptsResponse(),
		saveProjectMemoryPrompts: async (input: RuntimeProjectMemoryPromptsSaveRequest) => {
			const existing = await loadGlobalMemoryPrompts();
			await saveGlobalMemoryPrompts({
				...(existing.creationPrompt !== undefined ? { creationPrompt: existing.creationPrompt } : {}),
				...(existing.compactionPrompt !== undefined ? { compactionPrompt: existing.compactionPrompt } : {}),
				...(input.creationPrompt !== undefined ? { creationPrompt: input.creationPrompt } : {}),
				...(input.compactionPrompt !== undefined ? { compactionPrompt: input.compactionPrompt } : {}),
			});
			return await buildPromptsResponse();
		},
		consolidateProjectMemory: async (scope) =>
			await runJob(async () => await consolidateProjectMemory(jobDeps, jobInput(scope)), scope, buildResponse),
		// The size budget gates the automatic pass; an explicit click is a request
		// to condense now, so the manual job is forced.
		compactProjectMemory: async (scope) =>
			await runJob(
				async () => await compactProjectMemory(jobDeps, jobInput(scope), { force: true }),
				scope,
				buildResponse,
			),
	};
}

async function buildPromptsResponse(): Promise<RuntimeProjectMemoryPrompts> {
	const prompts = await loadGlobalMemoryPrompts();
	return {
		creationPrompt: prompts.creationPrompt ?? DEFAULT_MEMORY_CREATION_PROMPT,
		compactionPrompt: prompts.compactionPrompt ?? DEFAULT_MEMORY_COMPACTION_PROMPT,
		creationPromptDefault: DEFAULT_MEMORY_CREATION_PROMPT,
		compactionPromptDefault: DEFAULT_MEMORY_COMPACTION_PROMPT,
	};
}

async function saveAndBuild(
	scope: RuntimeTrpcWorkspaceScope,
	content: string,
	buildResponse: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeProjectMemoryResponse>,
): Promise<RuntimeProjectMemoryResponse> {
	await saveProjectMemoryContent(scope.workspacePath, content);
	return await buildResponse(scope);
}

function jobInput(scope: RuntimeTrpcWorkspaceScope): { workspaceId: string; repoRoot: string } {
	return { workspaceId: scope.workspaceId, repoRoot: scope.workspacePath };
}

async function runJob(
	job: () => Promise<ProjectMemoryJobResult>,
	scope: RuntimeTrpcWorkspaceScope,
	buildResponse: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeProjectMemoryResponse>,
): Promise<RuntimeProjectMemoryJobResponse> {
	const result = await job();
	// Touch buildResponse so callers can refresh job/size state immediately after.
	await buildResponse(scope);
	return result;
}
