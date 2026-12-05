// Compaction for the raw archive: replace an old sealed range with one LLM
// digest entry, so a range that would otherwise be pruned stays findable.
//
// The digest file takes the *lowest* seal index of the range it replaces, so the
// read order (index ascending, active last) is unchanged and a consumer's
// watermark still resumes from a sane place.
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { ResolvedClineLaunchConfig } from "../cline-sdk/cline-provider-service";
import { runSdkOneShotCompletion } from "../cline-sdk/sdk-provider-boundary";
import { lockedFileSystem } from "../fs/locked-file-system";
import { applyTemplate } from "./memory-text";
import { type ProjectMemoryArchiveEntry, readArchiveFileEntries, renderArchiveHistory } from "./project-memory-archive";
import { getSealedArchiveFileName, listArchiveFileNames, parseArchiveFileName } from "./project-memory-archive-files";
import { describeArchiveFile } from "./project-memory-archive-manage";
import {
	loadArchiveConsumption,
	removeArchiveWatermarks,
	saveArchiveConsumption,
} from "./project-memory-archive-state";
import { getWorkspaceArchiveDir } from "./project-memory-paths";
import { loadGlobalMemoryPrompts } from "./project-memory-store";

export interface ArchiveDigestDeps {
	resolveLaunchConfig: () => Promise<Pick<ResolvedClineLaunchConfig, "providerId" | "modelId" | "apiKey" | "baseUrl">>;
	runCompletion?: typeof runSdkOneShotCompletion;
}

/** A digest pass below this many entries is not worth a model call. */
export const MIN_DIGEST_ENTRIES = 8;
const MAX_DIGEST_INPUT_BYTES = 48 * 1024;
const MAX_DIGEST_OUTPUT_TOKENS = 2048;
const MAX_DIGEST_BYTES = 4096;

export const DEFAULT_ARCHIVE_DIGEST_PROMPT = `Condense a range of archived coding-agent activity into one digest entry that will be kept in place of the original entries. Someone will search this archive later, so it has to be findable and specific.

Rules:
- Output ONLY markdown bullets. No preamble and no outer code fence.
- Keep decisions, what changed, commands that mattered, file paths, gotchas and anything still unresolved.
- Drop pleasantries, repeated tool output, and anything that is already obvious from the code.
- Stay under approximately {{max_bytes}} bytes.

Activity ({{entries}} entries, {{from}} to {{to}}):
{{history}}`;

export interface ArchiveDigestPlanTask {
	taskId: string;
	/** Sealed files to replace, oldest first — always a contiguous run. */
	files: string[];
	lowestSealIndex: number;
	entries: number;
	bytes: number;
	oldestTs: number;
	newestTs: number;
}

export interface ArchiveDigestPlan {
	cutoffTs: number;
	tasks: ArchiveDigestPlanTask[];
	/** Tasks with an old range too small to be worth a model call. */
	tooSmall: string[];
}

export interface ArchiveDigestOptions {
	olderThanMs: number;
	taskId?: string;
	now?: number;
	minEntries?: number;
}

export interface ArchiveDigestTaskResult {
	taskId: string;
	files: number;
	entries: number;
	digestBytes: number;
}

export interface ArchiveDigestResult {
	ok: boolean;
	tasks: ArchiveDigestTaskResult[];
	tooSmall: string[];
	error?: string;
}

export async function planArchiveDigest(
	workspaceId: string,
	taskIds: string[],
	options: ArchiveDigestOptions,
): Promise<ArchiveDigestPlan> {
	const now = options.now ?? Date.now();
	const minEntries = options.minEntries ?? MIN_DIGEST_ENTRIES;
	const cutoffTs = now - options.olderThanMs;
	const plan: ArchiveDigestPlan = { cutoffTs, tasks: [], tooSmall: [] };
	const selected = options.taskId ? taskIds.filter((taskId) => taskId === options.taskId) : taskIds;
	for (const taskId of selected) {
		const files: string[] = [];
		let entries = 0;
		let bytes = 0;
		let lowestSealIndex: number | null = null;
		let oldestTs: number | null = null;
		let newestTs: number | null = null;
		for (const fileName of await listArchiveFileNames(workspaceId, taskId)) {
			const parsed = parseArchiveFileName(fileName);
			// The active file is never digested: it holds the newest data.
			if (!parsed?.sealIndex) {
				continue;
			}
			const file = await describeArchiveFile(workspaceId, fileName);
			if (!file || file.newestTs === null || file.newestTs >= cutoffTs) {
				// Only a contiguous run from the oldest file may be replaced, or the
				// digest would sort between entries it does not cover.
				break;
			}
			files.push(fileName);
			entries += file.entries;
			bytes += file.bytes;
			lowestSealIndex = lowestSealIndex === null ? parsed.sealIndex : Math.min(lowestSealIndex, parsed.sealIndex);
			oldestTs = oldestTs === null ? file.oldestTs : Math.min(oldestTs, file.oldestTs ?? oldestTs);
			newestTs = newestTs === null ? file.newestTs : Math.max(newestTs, file.newestTs);
		}
		if (files.length === 0 || lowestSealIndex === null || oldestTs === null || newestTs === null) {
			continue;
		}
		if (entries < minEntries) {
			plan.tooSmall.push(taskId);
			continue;
		}
		plan.tasks.push({ taskId, files, lowestSealIndex, entries, bytes, oldestTs, newestTs });
	}
	return plan;
}

export async function executeArchiveDigest(
	deps: ArchiveDigestDeps,
	workspaceId: string,
	plan: ArchiveDigestPlan,
): Promise<ArchiveDigestResult> {
	const results: ArchiveDigestTaskResult[] = [];
	if (plan.tasks.length === 0) {
		return { ok: true, tasks: results, tooSmall: plan.tooSmall };
	}
	try {
		const launchConfig = await deps.resolveLaunchConfig();
		if (!launchConfig.modelId) {
			throw new Error("No default model is configured for archive compaction.");
		}
		const runCompletion = deps.runCompletion ?? runSdkOneShotCompletion;
		// Editable in Settings -> Memory like every other memory prompt, so the
		// wording that shapes a digest is not buried in code.
		const template = (await loadGlobalMemoryPrompts()).archiveDigestPrompt ?? DEFAULT_ARCHIVE_DIGEST_PROMPT;
		for (const task of plan.tasks) {
			const entries: ProjectMemoryArchiveEntry[] = [];
			for (const fileName of task.files) {
				entries.push(...(await readArchiveFileEntries(workspaceId, fileName)));
			}
			const completion = await runCompletion({
				providerId: launchConfig.providerId,
				modelId: launchConfig.modelId,
				apiKey: launchConfig.apiKey,
				baseUrl: launchConfig.baseUrl,
				systemPrompt:
					"You condense archived agent activity into one searchable digest. Answer with markdown bullets only.",
				userPrompt: applyTemplate(template, {
					history: renderArchiveHistory(entries, MAX_DIGEST_INPUT_BYTES) || "(no readable entries)",
					entries: String(entries.length),
					from: new Date(task.oldestTs).toISOString(),
					to: new Date(task.newestTs).toISOString(),
					max_bytes: String(MAX_DIGEST_BYTES),
				}),
				maxOutputTokens: MAX_DIGEST_OUTPUT_TOKENS,
			});
			const digest = completion.trim();
			if (!digest) {
				continue;
			}
			await replaceFilesWithDigest(workspaceId, task, digest);
			results.push({
				taskId: task.taskId,
				files: task.files.length,
				entries: task.entries,
				digestBytes: Buffer.byteLength(digest, "utf8"),
			});
		}
		return { ok: true, tasks: results, tooSmall: plan.tooSmall };
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return { ok: false, tasks: results, tooSmall: plan.tooSmall, error: message };
	}
}

async function replaceFilesWithDigest(workspaceId: string, task: ArchiveDigestPlanTask, digest: string): Promise<void> {
	const digestFileName = getSealedArchiveFileName(task.taskId, task.lowestSealIndex);
	const entry: ProjectMemoryArchiveEntry = {
		// The digest inherits the range's newest timestamp, so an age-based prune
		// retires it on the same schedule as the entries it replaced: compaction
		// keeps a summarised window, pruning ends it.
		ts: task.newestTs,
		taskId: task.taskId,
		role: "summary",
		content: digest,
		meta: {
			kind: "digest",
			entries: task.entries,
			coversTs: [task.oldestTs, task.newestTs],
			replacedFiles: task.files,
		},
	};
	await lockedFileSystem.writeTextFileAtomic(
		join(getWorkspaceArchiveDir(workspaceId), digestFileName),
		`${JSON.stringify(entry)}\n`,
		{ executable: false },
	);
	for (const fileName of task.files) {
		if (fileName === digestFileName) {
			continue;
		}
		await rm(join(getWorkspaceArchiveDir(workspaceId), fileName), { force: true });
	}
	// The watermark pointed into files that no longer exist in that shape.
	const consumption = await loadArchiveConsumption(workspaceId);
	if (consumption.consumed[task.taskId]) {
		await saveArchiveConsumption(workspaceId, removeArchiveWatermarks(consumption, [task.taskId]));
	}
}
