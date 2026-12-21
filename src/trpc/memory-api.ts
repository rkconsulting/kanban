// Runtime-facing handlers for repo-local project memory and the background
// consolidation/compaction jobs. Mirrors hooks-api/projects-api so runtime-api
// stays a coordinator rather than growing a memory subsystem inside it.
import { createClineProviderService } from "../cline-sdk/cline-provider-service";
import type {
	RuntimeGlobalMemoryResponse,
	RuntimeGlobalMemorySaveRequest,
	RuntimeGlobalMemorySettingsSaveRequest,
	RuntimeGlobalShorthandSaveRequest,
	RuntimeProjectMemoryJobResponse,
	RuntimeProjectMemoryPrompts,
	RuntimeProjectMemoryPromptsSaveRequest,
	RuntimeProjectMemoryResponse,
	RuntimeProjectMemorySaveRequest,
	RuntimeProjectMemorySettingsSaveRequest,
} from "../core/api-contract";
import {
	compactGlobalMemory,
	consolidateGlobalMemory,
	getGlobalMemoryJobState,
} from "../memory/global-memory-consolidation";
import { resolveProjectReference } from "../memory/global-memory-directory";
import { appendRulesToClineRules, distillGlobalMemoryToRules } from "../memory/global-memory-distill";
import { resolveGlobalMemoryInjectionWithOverview } from "../memory/global-memory-injection";
import { getGlobalMemoryPath } from "../memory/global-memory-paths";
import {
	DEFAULT_GLOBAL_MEMORY_COMPACTION_PROMPT,
	DEFAULT_GLOBAL_MEMORY_CREATION_PROMPT,
} from "../memory/global-memory-prompt";
import {
	appendGlobalMemoryFact,
	getGlobalMemorySize,
	loadGlobalMemoryContent,
	loadGlobalMemorySettings,
	removeGlobalShorthand,
	saveGlobalMemoryContent,
	saveGlobalMemorySettings,
	upsertGlobalShorthand,
} from "../memory/global-memory-store";
import { listArchiveTaskIds } from "../memory/project-memory-archive";
import {
	DEFAULT_ARCHIVE_DIGEST_PROMPT,
	executeArchiveDigest,
	planArchiveDigest,
} from "../memory/project-memory-archive-digest";
import {
	describeArchiveWorkspace,
	executeArchivePrune,
	planArchivePrune,
} from "../memory/project-memory-archive-manage";
import { loadArchivePolicy, saveArchivePolicy } from "../memory/project-memory-archive-policy";
import {
	compactProjectMemory,
	consolidateProjectMemory,
	getProjectMemoryJobState,
	type ProjectMemoryJobDeps,
	type ProjectMemoryJobResult,
} from "../memory/project-memory-consolidation";
import { getProjectMemoryPath } from "../memory/project-memory-paths";
import {
	DEFAULT_MEMORY_COMPACTION_PROMPT,
	DEFAULT_MEMORY_CREATION_PROMPT,
	DEFAULT_MEMORY_MERGE_PROMPT,
} from "../memory/project-memory-settings";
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

const DAY_MS = 24 * 60 * 60 * 1000;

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
		// Both layers' prompts live in `memory-defaults.json`: they are app-wide
		// defaults, so a project can never pin one.
		getProjectMemoryPrompts: async () => await buildPromptsResponse(),
		saveProjectMemoryPrompts: async (input: RuntimeProjectMemoryPromptsSaveRequest) => {
			const existing = await loadGlobalMemoryPrompts();
			await saveGlobalMemoryPrompts({
				...existing,
				...(input.creationPrompt !== undefined ? { creationPrompt: input.creationPrompt } : {}),
				...(input.compactionPrompt !== undefined ? { compactionPrompt: input.compactionPrompt } : {}),
				...(input.mergePrompt !== undefined ? { mergePrompt: input.mergePrompt } : {}),
				...(input.globalCreationPrompt !== undefined ? { globalCreationPrompt: input.globalCreationPrompt } : {}),
				...(input.globalCompactionPrompt !== undefined
					? { globalCompactionPrompt: input.globalCompactionPrompt }
					: {}),
				...(input.archiveDigestPrompt !== undefined ? { archiveDigestPrompt: input.archiveDigestPrompt } : {}),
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
		// Machine-wide, so nothing here takes a workspace scope.
		getGlobalMemory: async () => await buildGlobalResponse(),
		saveGlobalMemory: async (input: RuntimeGlobalMemorySaveRequest) => {
			await saveGlobalMemoryContent(input.content);
			return await buildGlobalResponse();
		},
		appendGlobalMemory: async (text: string) => {
			await appendGlobalMemoryFact(text);
			return await buildGlobalResponse();
		},
		saveGlobalMemorySettings: async (input: RuntimeGlobalMemorySettingsSaveRequest) => {
			await saveGlobalMemorySettings({
				...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
				...(input.maxBytes !== undefined ? { maxBytes: input.maxBytes } : {}),
				...(input.consolidationEnabled !== undefined ? { consolidationEnabled: input.consolidationEnabled } : {}),
				...(input.compactionEnabled !== undefined ? { compactionEnabled: input.compactionEnabled } : {}),
			});
			return await buildGlobalResponse();
		},
		// A conflict is a value, not an error: it is the one thing the UI has to act
		// on (offer the explicit re-point), and a thrown message left it guessing.
		setGlobalShorthand: async (input: RuntimeGlobalShorthandSaveRequest) => {
			const overview = await resolveGlobalMemoryInjectionWithOverview({ repoPath: null });
			const row = resolveProjectReference(input.project, overview.overview.rows);
			if (!row) {
				const known = overview.overview.rows.map((entry) => entry.name).join(", ");
				throw new Error(`Unknown project "${input.project}". Known projects: ${known || "(none registered yet)"}.`);
			}
			const result = await upsertGlobalShorthand({
				short: input.shorthand,
				project: row.name,
				force: input.force === true,
			});
			if (result.conflict) {
				return {
					ok: false as const,
					conflict: {
						shorthand: input.shorthand.trim(),
						previousProject: result.previousProject ?? "another project",
					},
				};
			}
			return { ok: true as const, memory: await buildGlobalResponse() };
		},
		removeGlobalShorthand: async (shorthand: string) => {
			await removeGlobalShorthand(shorthand);
			return await buildGlobalResponse();
		},
		consolidateGlobalMemory: async () => await consolidateGlobalMemory(jobDeps),
		// A click is a request to condense now, so the budget must not veto it.
		compactGlobalMemory: async () => await compactGlobalMemory(jobDeps, { force: true }),
		distillGlobalMemory: async (scope) =>
			await distillGlobalMemoryToRules(jobDeps, { repoRoot: scope.workspacePath }),
		appendRulesToClineRules: async (scope, rules) => ({
			ok: true,
			...(await appendRulesToClineRules(scope.workspacePath, rules)),
		}),
		getArchiveStats: async (scope) =>
			await describeArchiveWorkspace(scope.workspaceId, await listArchiveTaskIds(scope.workspaceId)),
		getArchivePolicy: async () => await loadArchivePolicy(),
		saveArchivePolicy: async (input) => await saveArchivePolicy(input),
		pruneArchive: async (scope, input) => {
			const taskIds = await listArchiveTaskIds(scope.workspaceId);
			const plan = await planArchivePrune(scope.workspaceId, taskIds, {
				olderThanMs: input.olderThanDays * DAY_MS,
			});
			if (!input.apply) {
				return { ok: true, dryRun: true, plan };
			}
			return {
				ok: true,
				dryRun: false,
				plan,
				result: await executeArchivePrune(scope.workspaceId, plan),
			};
		},
		compactArchive: async (scope, input) => {
			const taskIds = await listArchiveTaskIds(scope.workspaceId);
			const plan = await planArchiveDigest(scope.workspaceId, taskIds, {
				olderThanMs: input.olderThanDays * DAY_MS,
			});
			const response = {
				cutoffTs: plan.cutoffTs,
				tooSmall: plan.tooSmall,
				tasks: plan.tasks.map((task) => ({
					taskId: task.taskId,
					files: task.files.length,
					entries: task.entries,
					bytes: task.bytes,
					oldestTs: task.oldestTs,
					newestTs: task.newestTs,
				})),
			};
			if (!input.apply) {
				return { ok: true, dryRun: true, plan: response };
			}
			const result = await executeArchiveDigest(jobDeps, scope.workspaceId, plan);
			return {
				ok: true,
				dryRun: false,
				plan: response,
				result: {
					ok: result.ok,
					tasks: result.tasks,
					...(result.error ? { error: result.error } : {}),
				},
			};
		},
	};
}

/**
 * The machine-wide view: the file itself plus the project directory as it would
 * be injected, including the rendered block size (the number that decides
 * whether the budget is comfortable or full).
 */
async function buildGlobalResponse(): Promise<RuntimeGlobalMemoryResponse> {
	const [content, size, settings, injection, job] = await Promise.all([
		loadGlobalMemoryContent(),
		getGlobalMemorySize(),
		loadGlobalMemorySettings(),
		resolveGlobalMemoryInjectionWithOverview({ repoPath: null }),
		getGlobalMemoryJobState(),
	]);
	return {
		path: getGlobalMemoryPath(),
		exists: content.trim().length > 0,
		content,
		size,
		settings,
		projects: injection.overview.rows.map((row) => ({
			workspaceId: row.workspaceId,
			name: row.name,
			path: row.path,
			displayPath: row.displayPath,
			shorthands: row.shorthands,
			missing: row.missing,
		})),
		injectedBytes: injection.overview.injectedBytes,
		job,
	};
}

async function buildPromptsResponse(): Promise<RuntimeProjectMemoryPrompts> {
	const prompts = await loadGlobalMemoryPrompts();
	return {
		creationPrompt: prompts.creationPrompt ?? DEFAULT_MEMORY_CREATION_PROMPT,
		compactionPrompt: prompts.compactionPrompt ?? DEFAULT_MEMORY_COMPACTION_PROMPT,
		mergePrompt: prompts.mergePrompt ?? DEFAULT_MEMORY_MERGE_PROMPT,
		creationPromptDefault: DEFAULT_MEMORY_CREATION_PROMPT,
		compactionPromptDefault: DEFAULT_MEMORY_COMPACTION_PROMPT,
		mergePromptDefault: DEFAULT_MEMORY_MERGE_PROMPT,
		globalCreationPrompt: prompts.globalCreationPrompt ?? DEFAULT_GLOBAL_MEMORY_CREATION_PROMPT,
		globalCompactionPrompt: prompts.globalCompactionPrompt ?? DEFAULT_GLOBAL_MEMORY_COMPACTION_PROMPT,
		globalCreationPromptDefault: DEFAULT_GLOBAL_MEMORY_CREATION_PROMPT,
		globalCompactionPromptDefault: DEFAULT_GLOBAL_MEMORY_COMPACTION_PROMPT,
		archiveDigestPrompt: prompts.archiveDigestPrompt ?? DEFAULT_ARCHIVE_DIGEST_PROMPT,
		archiveDigestPromptDefault: DEFAULT_ARCHIVE_DIGEST_PROMPT,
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
