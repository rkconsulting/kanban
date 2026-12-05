// Inspection and pruning for the local raw history archive.
//
// The archive is permanent by default, so nothing here runs implicitly: a prune
// is planned first (what would go, what has to stay), and only an explicit
// `--yes` deletes anything. Pruning works on **whole sealed files**, because a
// file rewritten in place invalidates the `{ file, entries }` watermark a
// consumer is holding; a file that straddles the cutoff is kept and reported.
import { rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { readArchiveFileEntries } from "./project-memory-archive";
import { listArchiveFileNames, parseArchiveFileName } from "./project-memory-archive-files";
import {
	loadArchiveConsumption,
	removeArchiveWatermarks,
	saveArchiveConsumption,
} from "./project-memory-archive-state";
import { getWorkspaceArchiveDir } from "./project-memory-paths";

export interface ArchiveFileStat {
	fileName: string;
	taskId: string;
	/** A sealed file is immutable; the active file is the one still growing. */
	sealed: boolean;
	entries: number;
	bytes: number;
	oldestTs: number | null;
	newestTs: number | null;
}

export interface ArchiveTaskStats {
	taskId: string;
	files: number;
	entries: number;
	bytes: number;
	oldestTs: number | null;
	newestTs: number | null;
}

export interface ArchiveWorkspaceStats {
	workspaceId: string;
	files: number;
	entries: number;
	bytes: number;
	oldestTs: number | null;
	newestTs: number | null;
	tasks: ArchiveTaskStats[];
}

interface TimestampRange {
	oldestTs: number | null;
	newestTs: number | null;
}

function mergeRange(left: TimestampRange, right: TimestampRange): TimestampRange {
	return {
		oldestTs: left.oldestTs === null ? right.oldestTs : Math.min(left.oldestTs, right.oldestTs ?? left.oldestTs),
		newestTs: left.newestTs === null ? right.newestTs : Math.max(left.newestTs, right.newestTs ?? left.newestTs),
	};
}

function readEntryTs(entry: { ts?: unknown }): number | null {
	return typeof entry.ts === "number" && Number.isFinite(entry.ts) ? entry.ts : null;
}

export async function describeArchiveFile(workspaceId: string, fileName: string): Promise<ArchiveFileStat | null> {
	const parsed = parseArchiveFileName(fileName);
	if (!parsed) {
		return null;
	}
	let bytes = 0;
	try {
		bytes = (await stat(join(getWorkspaceArchiveDir(workspaceId), fileName))).size;
	} catch {
		return null;
	}
	const timestamps = (await readArchiveFileEntries(workspaceId, fileName))
		.map(readEntryTs)
		.filter((ts): ts is number => ts !== null);
	return {
		fileName,
		taskId: parsed.taskId,
		sealed: parsed.sealIndex !== null,
		entries: timestamps.length,
		bytes,
		oldestTs: timestamps.length > 0 ? Math.min(...timestamps) : null,
		newestTs: timestamps.length > 0 ? Math.max(...timestamps) : null,
	};
}

export async function describeArchiveTask(workspaceId: string, taskId: string): Promise<ArchiveTaskStats> {
	const stats: ArchiveTaskStats = {
		taskId,
		files: 0,
		entries: 0,
		bytes: 0,
		oldestTs: null,
		newestTs: null,
	};
	for (const fileName of await listArchiveFileNames(workspaceId, taskId)) {
		const file = await describeArchiveFile(workspaceId, fileName);
		if (!file) {
			continue;
		}
		stats.files += 1;
		stats.entries += file.entries;
		stats.bytes += file.bytes;
		const range = mergeRange(stats, file);
		stats.oldestTs = range.oldestTs;
		stats.newestTs = range.newestTs;
	}
	return stats;
}

export async function describeArchiveWorkspace(workspaceId: string, taskIds: string[]): Promise<ArchiveWorkspaceStats> {
	const summary: ArchiveWorkspaceStats = {
		workspaceId,
		files: 0,
		entries: 0,
		bytes: 0,
		oldestTs: null,
		newestTs: null,
		tasks: [],
	};
	for (const taskId of taskIds) {
		const task = await describeArchiveTask(workspaceId, taskId);
		summary.tasks.push(task);
		summary.files += task.files;
		summary.entries += task.entries;
		summary.bytes += task.bytes;
		const range = mergeRange(summary, task);
		summary.oldestTs = range.oldestTs;
		summary.newestTs = range.newestTs;
	}
	return summary;
}

export interface ArchivePruneCandidate {
	fileName: string;
	taskId: string;
	entries: number;
	bytes: number;
	newestTs: number;
}

export interface ArchivePrunePlan {
	cutoffTs: number;
	/** Sealed files whose newest entry predates the cutoff. */
	candidates: ArchivePruneCandidate[];
	/** Sealed files that straddle the cutoff; they are kept whole. */
	straddling: Array<{ fileName: string; taskId: string; newestTs: number }>;
	deletedEntries: number;
	deletedBytes: number;
}

export interface ArchivePruneOptions {
	olderThanMs: number;
	taskId?: string;
	now?: number;
}

export async function planArchivePrune(
	workspaceId: string,
	taskIds: string[],
	options: ArchivePruneOptions,
): Promise<ArchivePrunePlan> {
	const now = options.now ?? Date.now();
	const cutoffTs = now - options.olderThanMs;
	const plan: ArchivePrunePlan = {
		cutoffTs,
		candidates: [],
		straddling: [],
		deletedEntries: 0,
		deletedBytes: 0,
	};
	const selected = options.taskId ? taskIds.filter((taskId) => taskId === options.taskId) : taskIds;
	for (const taskId of selected) {
		for (const fileName of await listArchiveFileNames(workspaceId, taskId)) {
			const parsed = parseArchiveFileName(fileName);
			// The active file is still growing and holds the newest entries, so a
			// prune by age can never apply to it.
			if (!parsed?.sealIndex) {
				continue;
			}
			const file = await describeArchiveFile(workspaceId, fileName);
			if (!file || file.newestTs === null) {
				continue;
			}
			if (file.newestTs >= cutoffTs) {
				plan.straddling.push({ fileName: file.fileName, taskId, newestTs: file.newestTs });
				continue;
			}
			plan.candidates.push({
				fileName: file.fileName,
				taskId,
				entries: file.entries,
				bytes: file.bytes,
				newestTs: file.newestTs,
			});
			plan.deletedEntries += file.entries;
			plan.deletedBytes += file.bytes;
		}
	}
	return plan;
}

export interface ArchivePruneResult {
	deletedFiles: number;
	deletedEntries: number;
	deletedBytes: number;
	/** Tasks whose watermark was reset because it pointed into a deleted file. */
	resetWatermarks: string[];
}

export async function executeArchivePrune(workspaceId: string, plan: ArchivePrunePlan): Promise<ArchivePruneResult> {
	for (const candidate of plan.candidates) {
		await rm(join(getWorkspaceArchiveDir(workspaceId), candidate.fileName), { force: true });
	}
	const consumption = await loadArchiveConsumption(workspaceId);
	const stale = Array.from(new Set(plan.candidates.map((candidate) => candidate.taskId))).filter((taskId) => {
		const watermark = consumption.consumed[taskId];
		return watermark ? plan.candidates.some((candidate) => candidate.fileName === watermark.file) : false;
	});
	if (stale.length > 0) {
		await saveArchiveConsumption(workspaceId, removeArchiveWatermarks(consumption, stale));
	}
	return {
		deletedFiles: plan.candidates.length,
		deletedEntries: plan.deletedEntries,
		deletedBytes: plan.deletedBytes,
		resetWatermarks: stale,
	};
}

export interface ArchiveExportEntry extends Record<string, unknown> {
	archiveFile: string;
}

/** Exported history, one JSON object per line, so it can be piped into anything. */
export async function exportArchiveTask(workspaceId: string, taskId: string): Promise<ArchiveExportEntry[]> {
	const entries: ArchiveExportEntry[] = [];
	for (const fileName of await listArchiveFileNames(workspaceId, taskId)) {
		for (const entry of await readArchiveFileEntries(workspaceId, fileName)) {
			entries.push({ ...entry, archiveFile: fileName });
		}
	}
	return entries;
}
