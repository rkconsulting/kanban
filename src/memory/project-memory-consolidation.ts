// Turns local raw history into durable project memories, and condenses memories
// when they grow too large. LLM work runs through the SDK boundary helper so the
// rest of the runtime never imports the SDK directly.
import type { ResolvedClineLaunchConfig } from "../cline-sdk/cline-provider-service";
import { runSdkOneShotCompletion } from "../cline-sdk/sdk-provider-boundary";
import type { RuntimeProjectMemoryJobSkipReason } from "../core/api-contract";
import { type MemoryOnlyPushResult, pushMemoryOnlyCommits } from "./memory-only-push";
import {
	type ArchiveWatermark,
	listArchiveTaskIds,
	readArchiveEntriesSince,
	renderArchiveHistory,
} from "./project-memory-archive";
import {
	applyArchiveWatermarks,
	getArchiveWatermark,
	loadArchiveConsumption,
	saveArchiveConsumption,
} from "./project-memory-archive-state";
import { commitProjectMemory, type ProjectMemoryCommitResult } from "./project-memory-commit";
import { renderMemoryCompactionPrompt, renderMemoryCreationPrompt } from "./project-memory-prompt";
import type { ProjectMemorySettings } from "./project-memory-settings";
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
	/** Why the pass did no work, so a no-op click can explain itself. */
	skipped?: RuntimeProjectMemoryJobSkipReason;
	/** What happened to the git commit of the rewritten memory file. */
	commit?: ProjectMemoryCommitResult;
	/** What happened when Kanban tried to push its own memory commits. */
	push?: MemoryOnlyPushResult;
}

export interface ProjectMemoryJobDeps {
	resolveLaunchConfig: () => Promise<Pick<ResolvedClineLaunchConfig, "providerId" | "modelId" | "apiKey" | "baseUrl">>;
	runCompletion?: typeof runSdkOneShotCompletion;
	/** Auto-generated memory is committed for the user; injectable for tests. */
	commitMemory?: typeof commitProjectMemory;
	/** Memory-only commits are pushed so they never become a local divergence. */
	pushMemory?: typeof pushMemoryOnlyCommits;
}

export interface ProjectMemoryJobOptions {
	/**
	 * The size budget is a maintenance threshold for automatic passes, so a
	 * manual compaction honours the click instead of refusing it. The result
	 * still has to be worth a model call (`MANUAL_COMPACTION_MIN_BYTES`).
	 */
	force?: boolean;
}

const MEMORY_SYSTEM_PROMPT =
	"You maintain concise, durable project memory for a coding agent. Follow the user instructions exactly and output only markdown.";
const MAX_TASKS_PER_CONSOLIDATION = 20;
const MAX_HISTORY_BYTES = 48 * 1024;
/** A manual compaction below this size would only burn a model call. */
export const MANUAL_COMPACTION_MIN_BYTES = 1024;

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

/**
 * Commit the memory file and push Kanban's own commits.
 *
 * Both steps are best effort and never fail a memory pass: the memory is already saved, and
 * a checkout that cannot take the commit (or a push that loses a race) reports on the job
 * response for the dialog to show. Pushing here is what stops the checkout from carrying an
 * unpushed memory commit, which is the state that turns every later remote push into a
 * divergence the user has to resolve.
 *
 * The push runs even when this pass committed nothing: a pass only created a commit in the
 * instant it rewrote memory, so a push that lost a race there (a task landing on the same branch,
 * an offline moment) would otherwise never be retried and the checkout would sit ahead of origin
 * for good. The push gates itself on "is anything of ours ahead", so a settled checkout costs one
 * local read and no network.
 */
async function settleMemory(
	deps: ProjectMemoryJobDeps,
	input: { repoRoot: string },
	result: ProjectMemoryJobResult,
): Promise<ProjectMemoryJobResult> {
	const commit = await (deps.commitMemory ?? commitProjectMemory)(input.repoRoot);
	const push = await (deps.pushMemory ?? pushMemoryOnlyCommits)({ path: input.repoRoot });
	return { ...result, commit, push };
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
				return { ok: true, processed: 0, skipped: "consolidation_disabled" };
			}
			const archiveTaskIds = (await listArchiveTaskIds(input.workspaceId)).slice(0, MAX_TASKS_PER_CONSOLIDATION);
			if (archiveTaskIds.length === 0) {
				// Nothing new to distill, but an earlier pass may have left memory dirty because a
				// git operation was in progress. Settling it costs no model call and is what keeps
				// memory from sitting in the way of the next fast-forward.
				return await settleMemory(deps, input, { ok: true, processed: 0, skipped: "no_archived_history" });
			}

			const consumption = await loadArchiveConsumption(input.workspaceId);
			const historyParts: string[] = [];
			const pendingWatermarks: Array<{ taskId: string; watermark: ArchiveWatermark }> = [];
			let usedBytes = 0;
			let consumedTasks = 0;
			for (const taskId of archiveTaskIds) {
				const remaining = MAX_HISTORY_BYTES - usedBytes;
				if (remaining <= 0) {
					break;
				}
				// Resume where the last pass stopped instead of re-reading the
				// archive: the raw history is permanent, so progress is a
				// watermark, not a deletion.
				const result = await readArchiveEntriesSince(
					input.workspaceId,
					taskId,
					getArchiveWatermark(consumption, taskId),
					remaining,
				);
				if (result.next) {
					pendingWatermarks.push({ taskId, watermark: result.next });
				}
				if (result.entries.length === 0) {
					continue;
				}
				const rendered = renderArchiveHistory(result.entries, remaining);
				if (rendered.trim().length === 0) {
					continue;
				}
				historyParts.push(rendered);
				usedBytes += Buffer.byteLength(rendered, "utf8");
				consumedTasks += 1;
			}
			if (historyParts.length === 0) {
				return await settleMemory(deps, input, { ok: true, processed: 0, skipped: "no_archived_history" });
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
			// The archive is permanent: record how far this pass got so the next
			// one continues instead of re-reading (and never delete raw history).
			await saveArchiveConsumption(input.workspaceId, applyArchiveWatermarks(consumption, pendingWatermarks)).catch(
				() => undefined,
			);
			if (settings.compactionEnabled) {
				// A best-effort trim: the pass already rewrote memory, so a
				// compaction failure must never fail consolidation.
				await compactCurrentMemory(deps, input, settings).catch(() => undefined);
			}
			// One commit per pass: consolidation may be followed by a compaction
			// rewrite a moment later, and both land in the same memory file.
			return await settleMemory(deps, input, { ok: true, processed: consumedTasks });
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
	options: ProjectMemoryJobOptions = {},
): Promise<ProjectMemoryJobResult> {
	return await enqueue(input.workspaceId, async () => {
		runningWorkspaceIds.add(input.workspaceId);
		lastErrorByWorkspaceId.set(input.workspaceId, null);
		try {
			const settings = await resolveEffectiveProjectMemorySettings(input.repoRoot);
			if (!settings.compactionEnabled) {
				return { ok: true, processed: 0, skipped: "compaction_disabled" };
			}
			const outcome = await compactCurrentMemory(deps, input, settings, options);
			if (outcome.processed === 0) {
				return { ok: true, processed: 0, skipped: outcome.skipped };
			}
			return await settleMemory(deps, input, { ok: true, processed: outcome.processed });
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			lastErrorByWorkspaceId.set(input.workspaceId, message);
			return { ok: false, processed: 0, error: message };
		} finally {
			runningWorkspaceIds.delete(input.workspaceId);
		}
	});
}

interface CompactOutcome {
	processed: number;
	skipped?: RuntimeProjectMemoryJobSkipReason;
}

async function compactCurrentMemory(
	deps: ProjectMemoryJobDeps,
	input: { workspaceId: string; repoRoot: string },
	settings: ProjectMemorySettings,
	options: ProjectMemoryJobOptions = {},
): Promise<CompactOutcome> {
	const current = await loadProjectMemoryContent(input.repoRoot);
	if (!current.trim()) {
		return { processed: 0, skipped: "memory_empty" };
	}
	const size = await getProjectMemorySize(input.repoRoot);
	if (options.force) {
		// The size budget is a maintenance threshold for automatic passes, so an
		// explicit compaction only has to be worth a model call.
		if (size.bytes < MANUAL_COMPACTION_MIN_BYTES) {
			return { processed: 0, skipped: "memory_too_small" };
		}
	} else if (size.bytes <= settings.maxBytes) {
		return { processed: 0, skipped: "within_size_limit" };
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
		userPrompt: renderMemoryCompactionPrompt({
			template: settings.compactionPrompt,
			memory: current,
			maxBytes: settings.maxBytes,
		}),
		maxOutputTokens: estimateMaxOutputTokens(settings.maxBytes),
	});
	if (!completion.trim()) {
		return { processed: 0, skipped: "empty_result" };
	}
	await saveProjectMemoryContent(input.repoRoot, boundMemory(completion, settings.maxBytes));
	return { processed: 1 };
}
