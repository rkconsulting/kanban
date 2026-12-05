// The background pass for machine-wide memory.
//
// Input is the **project memories**, not the raw archives: they are already
// distilled, they are the portable artefact, and the project pass owns and
// consumes the archives on its own schedule. A per-project watermark
// (mtime + size of `.kanban/memory.md`) is what makes this pass incremental, so
// a tick with nothing new costs one stat per project and no model call.
import { readFile, stat } from "node:fs/promises";
import type { ResolvedClineLaunchConfig } from "../cline-sdk/cline-provider-service";
import { runSdkOneShotCompletion } from "../cline-sdk/sdk-provider-boundary";
import { lockedFileSystem } from "../fs/locked-file-system";
import { listWorkspaceIndexEntries } from "../state/workspace-state";
import { isTaskWorktreePath } from "../workspace/kanban-worktree-roots";
import { parseShorthandTable } from "./global-memory-directory";
import { getGlobalMemoryStatePath } from "./global-memory-paths";
import {
	DEFAULT_GLOBAL_MEMORY_COMPACTION_PROMPT,
	DEFAULT_GLOBAL_MEMORY_CREATION_PROMPT,
	type GlobalMemoryProjectMemory,
	renderGlobalMemoryCompactionPrompt,
	renderGlobalMemoryCreationPrompt,
} from "./global-memory-prompt";
import {
	getGlobalMemorySize,
	loadGlobalMemoryContent,
	loadGlobalMemorySettings,
	saveGlobalMemoryContent,
} from "./global-memory-store";
import { boundText } from "./memory-text";
import { getProjectMemoryPath } from "./project-memory-paths";
import { loadGlobalMemoryPrompts } from "./project-memory-store";

export type GlobalMemoryJobSkipReason =
	| "consolidation_disabled"
	| "compaction_disabled"
	| "no_project_memory"
	| "unchanged_inputs"
	| "memory_empty"
	| "within_size_limit"
	| "memory_too_small"
	| "empty_result"
	| "shorthand_table_lost";

export interface GlobalMemoryJobResult {
	ok: boolean;
	processed: number;
	error?: string;
	skipped?: GlobalMemoryJobSkipReason;
}

export interface GlobalMemoryJobDeps {
	resolveLaunchConfig: () => Promise<Pick<ResolvedClineLaunchConfig, "providerId" | "modelId" | "apiKey" | "baseUrl">>;
	runCompletion?: typeof runSdkOneShotCompletion;
}

export interface GlobalMemoryJobOptions {
	/** A click is a request to condense now, so the size budget must not veto it. */
	force?: boolean;
}

const MAX_PROJECTS_PER_PASS = 20;
const MAX_INPUT_BYTES = 48 * 1024;
const MAX_OUTPUT_TOKENS = 4096;
/** A forced compaction below this size would only burn a model call. */
export const MANUAL_GLOBAL_COMPACTION_MIN_BYTES = 1024;
const SYSTEM_PROMPT =
	"You maintain concise, durable machine-wide memory for a coding agent. Follow the user instructions exactly and output only markdown.";

interface ProjectMemorySnapshot {
	workspaceId: string;
	mtimeMs: number;
	bytes: number;
}

interface GlobalMemoryState {
	version: number;
	projects: Record<string, ProjectMemorySnapshot>;
	lastRunAt: number | null;
	lastSkipReason: string | null;
}

const STATE_VERSION = 1;

function createEmptyState(): GlobalMemoryState {
	return { version: STATE_VERSION, projects: {}, lastRunAt: null, lastSkipReason: null };
}

export function normalizeGlobalMemoryState(raw: unknown): GlobalMemoryState {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return createEmptyState();
	}
	const record = raw as Record<string, unknown>;
	const projects: Record<string, ProjectMemorySnapshot> = {};
	const rawProjects = record.projects;
	if (rawProjects && typeof rawProjects === "object" && !Array.isArray(rawProjects)) {
		for (const [workspaceId, value] of Object.entries(rawProjects as Record<string, unknown>)) {
			if (!value || typeof value !== "object" || Array.isArray(value)) {
				continue;
			}
			const entry = value as Record<string, unknown>;
			if (typeof entry.mtimeMs !== "number" || typeof entry.bytes !== "number") {
				continue;
			}
			projects[workspaceId] = { workspaceId, mtimeMs: entry.mtimeMs, bytes: entry.bytes };
		}
	}
	return {
		version: STATE_VERSION,
		projects,
		lastRunAt: typeof record.lastRunAt === "number" ? record.lastRunAt : null,
		lastSkipReason: typeof record.lastSkipReason === "string" ? record.lastSkipReason : null,
	};
}

async function loadState(): Promise<GlobalMemoryState> {
	try {
		return normalizeGlobalMemoryState(JSON.parse(await readFile(getGlobalMemoryStatePath(), "utf8")));
	} catch {
		return createEmptyState();
	}
}

async function saveState(state: GlobalMemoryState): Promise<void> {
	await lockedFileSystem.writeJsonFileAtomic(
		getGlobalMemoryStatePath(),
		{ ...state, version: STATE_VERSION },
		{ lock: null },
	);
}

const jobChain: { current: Promise<unknown> } = { current: Promise.resolve() };
let running = false;
let lastError: string | null = null;

export interface GlobalMemoryJobState {
	running: boolean;
	lastError: string | null;
	lastRunAt: number | null;
	lastSkipReason: string | null;
}

export async function getGlobalMemoryJobState(): Promise<GlobalMemoryJobState> {
	const state = await loadState();
	return {
		running,
		lastError,
		lastRunAt: state.lastRunAt,
		lastSkipReason: state.lastSkipReason,
	};
}

async function recordOutcome(skipReason: GlobalMemoryJobSkipReason | null): Promise<void> {
	const state = await loadState();
	await saveState({
		...state,
		lastRunAt: skipReason === null ? Date.now() : state.lastRunAt,
		lastSkipReason: skipReason,
	});
}

/**
 * The new memory must still carry every shorthand the old one had. An LLM may
 * rewrite this file, but it may not silently delete the user's vocabulary: a
 * lost row means the rewrite is refused and the old file kept.
 */
function wouldLoseShorthands(previous: string, next: string): boolean {
	const before = parseShorthandTable(previous);
	if (before.length === 0) {
		return false;
	}
	const after = new Set(parseShorthandTable(next).map((row) => row.short.toLowerCase()));
	return before.some((row) => !after.has(row.short.toLowerCase()));
}

/** Reads the project memories that changed since the last pass. */
async function collectProjectMemories(state: GlobalMemoryState): Promise<{
	projects: GlobalMemoryProjectMemory[];
	consumed: ProjectMemorySnapshot[];
	sawAny: boolean;
}> {
	const entries = (await listWorkspaceIndexEntries()).filter((entry) => !isTaskWorktreePath(entry.repoPath));
	const projects: GlobalMemoryProjectMemory[] = [];
	const consumed: ProjectMemorySnapshot[] = [];
	let sawAny = false;
	let usedBytes = 0;
	for (const entry of entries) {
		if (projects.length >= MAX_PROJECTS_PER_PASS || usedBytes >= MAX_INPUT_BYTES) {
			break;
		}
		const path = getProjectMemoryPath(entry.repoPath);
		let info: { mtimeMs: number; size: number };
		try {
			const stats = await stat(path);
			info = { mtimeMs: stats.mtimeMs, size: stats.size };
		} catch {
			continue;
		}
		sawAny = true;
		const previous = state.projects[entry.workspaceId];
		if (previous && previous.mtimeMs === info.mtimeMs && previous.bytes === info.size) {
			continue;
		}
		const memory = await readFile(path, "utf8").catch(() => "");
		if (!memory.trim()) {
			continue;
		}
		const segments = entry.repoPath.replaceAll("\\", "/").replace(/\/+$/u, "").split("/");
		projects.push({
			name: segments.at(-1) ?? entry.workspaceId,
			path: entry.repoPath,
			memory: memory.slice(0, MAX_INPUT_BYTES - usedBytes),
		});
		usedBytes += memory.length;
		consumed.push({ workspaceId: entry.workspaceId, mtimeMs: info.mtimeMs, bytes: info.size });
	}
	return { projects, consumed, sawAny };
}

export async function consolidateGlobalMemory(deps: GlobalMemoryJobDeps): Promise<GlobalMemoryJobResult> {
	const job = jobChain.current.then(async (): Promise<GlobalMemoryJobResult> => {
		running = true;
		lastError = null;
		try {
			const settings = await loadGlobalMemorySettings();
			if (!settings.consolidationEnabled) {
				await recordOutcome("consolidation_disabled");
				return { ok: true, processed: 0, skipped: "consolidation_disabled" };
			}
			const state = await loadState();
			const { projects, consumed, sawAny } = await collectProjectMemories(state);
			if (projects.length === 0) {
				const skipped: GlobalMemoryJobSkipReason = sawAny ? "unchanged_inputs" : "no_project_memory";
				await recordOutcome(skipped);
				return { ok: true, processed: 0, skipped };
			}
			const launchConfig = await deps.resolveLaunchConfig();
			if (!launchConfig.modelId) {
				throw new Error("No default model is configured for global memory consolidation.");
			}
			const prompts = await loadGlobalMemoryPrompts();
			const previous = await loadGlobalMemoryContent();
			const runCompletion = deps.runCompletion ?? runSdkOneShotCompletion;
			const completion = await runCompletion({
				providerId: launchConfig.providerId,
				modelId: launchConfig.modelId,
				apiKey: launchConfig.apiKey,
				baseUrl: launchConfig.baseUrl,
				systemPrompt: SYSTEM_PROMPT,
				userPrompt: renderGlobalMemoryCreationPrompt({
					template: prompts.globalCreationPrompt ?? DEFAULT_GLOBAL_MEMORY_CREATION_PROMPT,
					existingMemory: previous,
					projects,
					maxBytes: settings.maxBytes,
				}),
				maxOutputTokens: MAX_OUTPUT_TOKENS,
			});
			const next = boundText(completion.trim(), settings.maxBytes);
			if (!next) {
				throw new Error("Global memory consolidation returned an empty result.");
			}
			if (wouldLoseShorthands(previous, next)) {
				await recordOutcome("shorthand_table_lost");
				return { ok: true, processed: 0, skipped: "shorthand_table_lost" };
			}
			await saveGlobalMemoryContent(next);
			await saveState({
				...state,
				projects: {
					...state.projects,
					...Object.fromEntries(consumed.map((entry) => [entry.workspaceId, entry])),
				},
				lastRunAt: Date.now(),
				lastSkipReason: null,
			});
			if (settings.compactionEnabled) {
				// Best effort: the pass already wrote memory, so a compaction failure
				// must never fail consolidation.
				await compactCurrentGlobalMemory(deps, settings).catch(() => undefined);
			}
			return { ok: true, processed: projects.length };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			lastError = message;
			return { ok: false, processed: 0, error: message };
		} finally {
			running = false;
		}
	});
	jobChain.current = job.catch(() => undefined);
	return await job;
}

export async function compactGlobalMemory(
	deps: GlobalMemoryJobDeps,
	options: GlobalMemoryJobOptions = {},
): Promise<GlobalMemoryJobResult> {
	const job = jobChain.current.then(async (): Promise<GlobalMemoryJobResult> => {
		running = true;
		lastError = null;
		try {
			const settings = await loadGlobalMemorySettings();
			if (!settings.compactionEnabled) {
				await recordOutcome("compaction_disabled");
				return { ok: true, processed: 0, skipped: "compaction_disabled" };
			}
			const outcome = await compactCurrentGlobalMemory(deps, settings, options);
			if (outcome.processed === 0) {
				await recordOutcome(outcome.skipped ?? null);
				return { ok: true, processed: 0, ...(outcome.skipped ? { skipped: outcome.skipped } : {}) };
			}
			await recordOutcome(null);
			return { ok: true, processed: outcome.processed };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			lastError = message;
			return { ok: false, processed: 0, error: message };
		} finally {
			running = false;
		}
	});
	jobChain.current = job.catch(() => undefined);
	return await job;
}

interface CompactOutcome {
	processed: number;
	skipped?: GlobalMemoryJobSkipReason;
}

async function compactCurrentGlobalMemory(
	deps: GlobalMemoryJobDeps,
	settings: { maxBytes: number },
	options: GlobalMemoryJobOptions = {},
): Promise<CompactOutcome> {
	const current = await loadGlobalMemoryContent();
	if (!current.trim()) {
		return { processed: 0, skipped: "memory_empty" };
	}
	const size = await getGlobalMemorySize();
	if (options.force) {
		if (size.bytes < MANUAL_GLOBAL_COMPACTION_MIN_BYTES) {
			return { processed: 0, skipped: "memory_too_small" };
		}
	} else if (size.bytes <= settings.maxBytes) {
		return { processed: 0, skipped: "within_size_limit" };
	}
	const launchConfig = await deps.resolveLaunchConfig();
	if (!launchConfig.modelId) {
		throw new Error("No default model is configured for global memory compaction.");
	}
	const prompts = await loadGlobalMemoryPrompts();
	const runCompletion = deps.runCompletion ?? runSdkOneShotCompletion;
	const completion = await runCompletion({
		providerId: launchConfig.providerId,
		modelId: launchConfig.modelId,
		apiKey: launchConfig.apiKey,
		baseUrl: launchConfig.baseUrl,
		systemPrompt: SYSTEM_PROMPT,
		userPrompt: renderGlobalMemoryCompactionPrompt({
			template: prompts.globalCompactionPrompt ?? DEFAULT_GLOBAL_MEMORY_COMPACTION_PROMPT,
			memory: current,
			maxBytes: settings.maxBytes,
		}),
		maxOutputTokens: MAX_OUTPUT_TOKENS,
	});
	const next = boundText(completion.trim(), settings.maxBytes);
	if (!next) {
		return { processed: 0, skipped: "empty_result" };
	}
	if (wouldLoseShorthands(current, next)) {
		return { processed: 0, skipped: "shorthand_table_lost" };
	}
	await saveGlobalMemoryContent(next);
	return { processed: 1 };
}
