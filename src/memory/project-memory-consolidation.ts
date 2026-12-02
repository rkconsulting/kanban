// Turns local raw history into durable project memories, and condenses memories
// when they grow too large. LLM work runs through the SDK boundary helper so the
// rest of the runtime never imports the SDK directly.
import type { ResolvedClineLaunchConfig } from "../cline-sdk/cline-provider-service";
import { runSdkOneShotCompletion } from "../cline-sdk/sdk-provider-boundary";
import { clearArchive, listArchiveTaskIds, readArchiveEntries, renderArchiveHistory } from "./project-memory-archive";
import { commitProjectMemory, type ProjectMemoryCommitResult } from "./project-memory-commit";
import { renderMemoryCompactionPrompt, renderMemoryCreationPrompt } from "./project-memory-prompt";
import {
	getProjectMemorySize,
	loadProjectMemoryContent,
	resolveEffectiveProjectMemorySettings,
	saveProjectMemoryContent,
} from "./project-memory-store";

export interface ProjectMemoryJobResult {
	ok: boolean;
	processed: number;
	error?: string;
	/** What happened to the git commit of the rewritten memory file. */
	commit?: ProjectMemoryCommitResult;
}

export interface ProjectMemoryJobDeps {
	resolveLaunchConfig: () => Promise<Pick<ResolvedClineLaunchConfig, "providerId" | "modelId" | "apiKey" | "baseUrl">>;
	runCompletion?: typeof runSdkOneShotCompletion;
	/** Auto-generated memory is committed for the user; injectable for tests. */
	commitMemory?: typeof commitProjectMemory;
}

const MEMORY_SYSTEM_PROMPT =
	"You maintain concise, durable project memory for a coding agent. Follow the user instructions exactly and output only markdown.";
const MAX_TASKS_PER_CONSOLIDATION = 20;
const MAX_HISTORY_BYTES = 48 * 1024;

const jobChainByWorkspaceId = new Map<string, Promise<unknown>>();
const runningWorkspaceIds = new Set<string>();
const lastErrorByWorkspaceId = new Map<string, string | null>();

export interface ProjectMemoryJobState {
	running: boolean;
	lastError: string | null;
}

export function getProjectMemoryJobState(workspaceId: string): ProjectMemoryJobState {
	return {
		running: runningWorkspaceIds.has(workspaceId),
		lastError: lastErrorByWorkspaceId.get(workspaceId) ?? null,
	};
}

function enqueue<T>(workspaceId: string, task: () => Promise<T>): Promise<T> {
	const previous = jobChainByWorkspaceId.get(workspaceId) ?? Promise.resolve();
	const next = previous.then(task, task);
	jobChainByWorkspaceId.set(
		workspaceId,
		next.catch(() => undefined),
	);
	return next;
}

function boundMemory(content: string, maxBytes: number): string {
	const trimmed = content.trim();
	if (Buffer.byteLength(trimmed, "utf8") <= maxBytes) {
		return trimmed;
	}
	const suffix = "\n\n[memory truncated]";
	const limit = Math.max(0, maxBytes - Buffer.byteLength(suffix, "utf8"));
	return `${Buffer.from(trimmed, "utf8").subarray(0, limit).toString("utf8")}${suffix}`;
}

function estimateMaxOutputTokens(maxBytes: number): number {
	return Math.min(8192, Math.max(512, Math.ceil(maxBytes / 3)));
}

export async function consolidateProjectMemory(
	deps: ProjectMemoryJobDeps,
	input: { workspaceId: string; repoRoot: string },
): Promise<ProjectMemoryJobResult> {
	return await enqueue(input.workspaceId, async () => {
		runningWorkspaceIds.add(input.workspaceId);
		lastErrorByWorkspaceId.set(input.workspaceId, null);
		try {
			const settings = await resolveEffectiveProjectMemorySettings(input.repoRoot);
			if (!settings.consolidationEnabled) {
				return { ok: true, processed: 0 };
			}
			const archiveTaskIds = (await listArchiveTaskIds(input.workspaceId)).slice(0, MAX_TASKS_PER_CONSOLIDATION);
			if (archiveTaskIds.length === 0) {
				return { ok: true, processed: 0 };
			}

			const historyParts: string[] = [];
			const consumedTaskIds: string[] = [];
			let usedBytes = 0;
			for (const taskId of archiveTaskIds) {
				const entries = await readArchiveEntries(input.workspaceId, taskId);
				if (entries.length === 0) {
					consumedTaskIds.push(taskId);
					continue;
				}
				const remaining = MAX_HISTORY_BYTES - usedBytes;
				if (remaining <= 0) {
					break;
				}
				const rendered = renderArchiveHistory(entries, remaining);
				if (rendered.trim().length > 0) {
					historyParts.push(rendered);
					usedBytes += Buffer.byteLength(rendered, "utf8");
				}
				consumedTaskIds.push(taskId);
			}
			if (historyParts.length === 0) {
				return { ok: true, processed: 0 };
			}

			const launchConfig = await deps.resolveLaunchConfig();
			if (!launchConfig.modelId) {
				throw new Error("No default model is configured for memory consolidation.");
			}
			const existingMemory = await loadProjectMemoryContent(input.repoRoot);
			const prompt = renderMemoryCreationPrompt({
				template: settings.creationPrompt,
				existingMemory,
				history: historyParts.join("\n"),
				maxBytes: settings.maxBytes,
			});
			const runCompletion = deps.runCompletion ?? runSdkOneShotCompletion;
			const completion = await runCompletion({
				providerId: launchConfig.providerId,
				modelId: launchConfig.modelId,
				apiKey: launchConfig.apiKey,
				baseUrl: launchConfig.baseUrl,
				systemPrompt: MEMORY_SYSTEM_PROMPT,
				userPrompt: prompt,
				maxOutputTokens: estimateMaxOutputTokens(settings.maxBytes),
			});
			if (!completion.trim()) {
				throw new Error("Memory consolidation returned an empty result.");
			}
			await saveProjectMemoryContent(input.repoRoot, boundMemory(completion, settings.maxBytes));
			for (const taskId of consumedTaskIds) {
				await clearArchive(input.workspaceId, taskId).catch(() => undefined);
			}
			if (settings.compactionEnabled) {
				await compactCurrentMemory(deps, input, settings.compactionPrompt, settings.maxBytes).catch(
					() => undefined,
				);
			}
			// One commit per pass: consolidation may be followed by a compaction
			// rewrite a moment later, and both land in the same memory file.
			const commit = await (deps.commitMemory ?? commitProjectMemory)(input.repoRoot);
			return { ok: true, processed: consumedTaskIds.length, commit };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			lastErrorByWorkspaceId.set(input.workspaceId, message);
			return { ok: false, processed: 0, error: message };
		} finally {
			runningWorkspaceIds.delete(input.workspaceId);
		}
	});
}

export async function compactProjectMemory(
	deps: ProjectMemoryJobDeps,
	input: { workspaceId: string; repoRoot: string },
): Promise<ProjectMemoryJobResult> {
	return await enqueue(input.workspaceId, async () => {
		runningWorkspaceIds.add(input.workspaceId);
		lastErrorByWorkspaceId.set(input.workspaceId, null);
		try {
			const settings = await resolveEffectiveProjectMemorySettings(input.repoRoot);
			if (!settings.compactionEnabled) {
				return { ok: true, processed: 0 };
			}
			const processed = await compactCurrentMemory(deps, input, settings.compactionPrompt, settings.maxBytes);
			if (processed === 0) {
				return { ok: true, processed };
			}
			const commit = await (deps.commitMemory ?? commitProjectMemory)(input.repoRoot);
			return { ok: true, processed, commit };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			lastErrorByWorkspaceId.set(input.workspaceId, message);
			return { ok: false, processed: 0, error: message };
		} finally {
			runningWorkspaceIds.delete(input.workspaceId);
		}
	});
}

async function compactCurrentMemory(
	deps: ProjectMemoryJobDeps,
	input: { workspaceId: string; repoRoot: string },
	promptTemplate: string,
	maxBytes: number,
): Promise<number> {
	const current = await loadProjectMemoryContent(input.repoRoot);
	if (!current.trim()) {
		return 0;
	}
	const size = await getProjectMemorySize(input.repoRoot);
	if (size.bytes <= maxBytes) {
		return 0;
	}
	const launchConfig = await deps.resolveLaunchConfig();
	if (!launchConfig.modelId) {
		throw new Error("No default model is configured for memory compaction.");
	}
	const runCompletion = deps.runCompletion ?? runSdkOneShotCompletion;
	const completion = await runCompletion({
		providerId: launchConfig.providerId,
		modelId: launchConfig.modelId,
		apiKey: launchConfig.apiKey,
		baseUrl: launchConfig.baseUrl,
		systemPrompt: MEMORY_SYSTEM_PROMPT,
		userPrompt: renderMemoryCompactionPrompt({ template: promptTemplate, memory: current, maxBytes }),
		maxOutputTokens: estimateMaxOutputTokens(maxBytes),
	});
	if (!completion.trim()) {
		return 0;
	}
	await saveProjectMemoryContent(input.repoRoot, boundMemory(completion, maxBytes));
	return 1;
}
