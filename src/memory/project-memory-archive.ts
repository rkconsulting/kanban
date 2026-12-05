// Local-only raw history archive. Discarded/trimmed chat messages and task
// completions are appended here (JSONL) as input to memory consolidation.
// This never lives inside the repository, so full messages never enter git.
//
// The archive is append-only and permanent: a consumer records how far it read
// (`project-memory-archive-state.ts`) instead of deleting what it consumed.
// File layout and rotation live in `project-memory-archive-files.ts`.
import { appendFile, mkdir, readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { stripTaskStatusMarkers } from "../auto-continue/task-status-marker";
import { lockedFileSystem } from "../fs/locked-file-system";
import {
	getArchiveLockRequest,
	listArchiveFileNames,
	parseArchiveFileName,
	sealActiveFileIfFull,
} from "./project-memory-archive-files";
import { getWorkspaceArchiveDir, getWorkspaceArchivePath } from "./project-memory-paths";

export interface ProjectMemoryArchiveEntry {
	ts: number;
	taskId: string;
	role: string;
	content: string;
	meta?: Record<string, unknown>;
}

/**
 * When the active file reaches this size it is sealed into `<taskId>~<n>.jsonl`
 * and never modified again. Rotation replaces truncation because a watermark of
 * `{ file, entries }` is only sound while files are immutable once full.
 */
export const MAX_ACTIVE_ARCHIVE_BYTES = 4 * 1024 * 1024;

/** How much of a task's archive a consumer has already read. */
export interface ArchiveWatermark {
	/** Archive file the watermark points into (sealed name or the active file). */
	file: string;
	/** Entries already consumed within that file. */
	entries: number;
}

export interface ArchiveReadResult {
	entries: ProjectMemoryArchiveEntry[];
	/** Resume point after the last entry returned. */
	next: ArchiveWatermark | null;
	/** True when the byte budget stopped the read before the archive ended. */
	hasMore: boolean;
}

export interface AppendArchiveOptions {
	/** Rotation threshold; overridable so a test can seal without 4 MB. */
	maxActiveBytes?: number;
}

export async function appendArchiveEntries(
	workspaceId: string,
	taskId: string,
	entries: ProjectMemoryArchiveEntry[],
	options: AppendArchiveOptions = {},
): Promise<void> {
	if (entries.length === 0) {
		return;
	}
	const path = getWorkspaceArchivePath(workspaceId, taskId);
	const payload = `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
	// Task agents and the CLI can append to the same workspace archive, and the
	// rotation decision has to see a settled directory.
	await lockedFileSystem.withLock(getArchiveLockRequest(workspaceId), async () => {
		await mkdir(getWorkspaceArchiveDir(workspaceId), { recursive: true });
		await appendFile(path, payload, "utf8");
		await sealActiveFileIfFull(workspaceId, taskId, options.maxActiveBytes ?? MAX_ACTIVE_ARCHIVE_BYTES);
	});
}

/** Every entry of a task's archive, oldest file first. */
export async function readArchiveEntries(workspaceId: string, taskId: string): Promise<ProjectMemoryArchiveEntry[]> {
	const entries: ProjectMemoryArchiveEntry[] = [];
	for (const fileName of await listArchiveFileNames(workspaceId, taskId)) {
		entries.push(...(await readArchiveFileEntries(workspaceId, fileName)));
	}
	return entries;
}

/** One archive file's entries, for readers that work file-by-file (stats, prune, export). */
export async function readArchiveFileEntries(
	workspaceId: string,
	fileName: string,
): Promise<ProjectMemoryArchiveEntry[]> {
	try {
		return parseArchiveLines(await readFile(join(getWorkspaceArchiveDir(workspaceId), fileName), "utf8"));
	} catch {
		return [];
	}
}

/**
 * Read what a consumer has not read yet, bounded by a byte budget.
 *
 * The returned watermark is the resume point after the last entry handed back,
 * so a pass that could not fit everything makes progress instead of repeating
 * itself. A watermark that points into a file which no longer exists (an
 * explicit prune) resets to the oldest surviving file; the consolidation prompt
 * merges duplicates, so the worst case is one redundant model call.
 */
export async function readArchiveEntriesSince(
	workspaceId: string,
	taskId: string,
	watermark: ArchiveWatermark | null,
	maxBytes: number,
): Promise<ArchiveReadResult> {
	const files = await listArchiveFileNames(workspaceId, taskId);
	if (files.length === 0) {
		return { entries: [], next: null, hasMore: false };
	}
	const watermarkIndex = watermark ? files.indexOf(watermark.file) : -1;
	const startIndex = watermarkIndex >= 0 ? watermarkIndex : 0;
	const entries: ProjectMemoryArchiveEntry[] = [];
	let used = 0;
	let next: ArchiveWatermark | null = null;
	for (let index = startIndex; index < files.length; index += 1) {
		const file = files[index] as string;
		const fileEntries = await readArchiveFileEntries(workspaceId, file);
		// A watermark pointing past the end of a file is clamped, not fatal.
		const requested = index === startIndex && watermarkIndex >= 0 ? Math.max(0, watermark?.entries ?? 0) : 0;
		let consumed = Math.min(requested, fileEntries.length);
		for (let entryIndex = consumed; entryIndex < fileEntries.length; entryIndex += 1) {
			const entry = fileEntries[entryIndex] as ProjectMemoryArchiveEntry;
			const byteLength = Buffer.byteLength(entry.content, "utf8") + 1;
			if (used + byteLength > maxBytes) {
				return { entries, next: { file, entries: consumed }, hasMore: true };
			}
			entries.push(entry);
			used += byteLength;
			consumed = entryIndex + 1;
		}
		next = { file, entries: consumed };
	}
	return { entries, next, hasMore: false };
}

export async function listArchiveTaskIds(workspaceId: string): Promise<string[]> {
	let names: string[];
	try {
		names = await readdir(getWorkspaceArchiveDir(workspaceId));
	} catch {
		return [];
	}
	const taskIds = new Set<string>();
	for (const name of names) {
		const parsed = parseArchiveFileName(name);
		if (parsed) {
			taskIds.add(parsed.taskId);
		}
	}
	return Array.from(taskIds).sort((left, right) => left.localeCompare(right));
}

export function renderArchiveHistory(entries: ProjectMemoryArchiveEntry[], maxBytes: number): string {
	const lines: string[] = [];
	let used = 0;
	for (const entry of entries) {
		const line = `- [${entry.role}] ${entry.content.trim()}`;
		if (!line) {
			continue;
		}
		const byteLength = Buffer.byteLength(line, "utf8") + 1;
		if (used + byteLength > maxBytes) {
			break;
		}
		lines.push(line);
		used += byteLength;
	}
	return lines.join("\n");
}

function parseArchiveLines(raw: string): ProjectMemoryArchiveEntry[] {
	const entries: ProjectMemoryArchiveEntry[] = [];
	for (const line of raw.split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) {
			continue;
		}
		try {
			const parsed = JSON.parse(trimmed) as ProjectMemoryArchiveEntry;
			if (parsed && typeof parsed.content === "string" && parsed.content.trim().length > 0) {
				entries.push(parsed);
			}
		} catch {
			// Ignore malformed lines; the archive is best-effort.
		}
	}
	return entries;
}

/** Archive chat messages that are being discarded from the in-memory view. */
export async function archiveDiscardedMessages(
	workspaceId: string,
	taskId: string,
	messages: ReadonlyArray<{ role: string; content: string; createdAt?: number }>,
): Promise<void> {
	const fallbackTs = Date.now();
	const entries: ProjectMemoryArchiveEntry[] = [];
	for (const message of messages) {
		const content = message.content.trim();
		if (!content) {
			continue;
		}
		entries.push({
			ts: message.createdAt ?? fallbackTs,
			taskId,
			role: message.role,
			content,
		});
	}
	await appendArchiveEntries(workspaceId, taskId, entries);
}

/**
 * Archive one finished agent turn as a single entry.
 *
 * The discard feed above only fires when a task holds more than 400 messages,
 * which a normal task never reaches, so without this the archive stays empty and
 * the consolidation pass has nothing to turn into memory. One short entry per
 * turn keeps the prompt small and the signal high.
 *
 * The status protocol trailer is Kanban's own bookkeeping and is not knowledge,
 * so it is stripped before the text ever reaches the archive.
 */
export async function archiveTurnCompletion(workspaceId: string, taskId: string, finalMessage: string): Promise<void> {
	const content = stripTaskStatusMarkers(finalMessage).trim();
	if (!content) {
		return;
	}
	await appendArchiveEntries(workspaceId, taskId, [
		{ ts: Date.now(), taskId, role: "assistant", content, meta: { kind: "turn_finished" } },
	]);
}
