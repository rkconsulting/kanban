// Local-only raw history archive. Discarded/trimmed chat messages and task
// completions are appended here (JSONL) as input to memory consolidation.
// This never lives inside the repository, so full messages never enter git.
import { appendFile, mkdir, readdir, readFile, rm, stat } from "node:fs/promises";
import { stripTaskStatusMarkers } from "../auto-continue/task-status-marker";
import { getWorkspaceArchiveDir, getWorkspaceArchivePath } from "./project-memory-paths";

export interface ProjectMemoryArchiveEntry {
	ts: number;
	taskId: string;
	role: string;
	content: string;
	meta?: Record<string, unknown>;
}

const MAX_ARCHIVE_BYTES_PER_TASK = 256 * 1024;

export async function appendArchiveEntries(
	workspaceId: string,
	taskId: string,
	entries: ProjectMemoryArchiveEntry[],
): Promise<void> {
	if (entries.length === 0) {
		return;
	}
	const dir = getWorkspaceArchiveDir(workspaceId);
	await mkdir(dir, { recursive: true });
	const path = getWorkspaceArchivePath(workspaceId, taskId);
	const payload = `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`;
	await appendFile(path, payload, "utf8");
	await trimArchiveIfLarge(workspaceId, taskId);
}

export async function readArchiveEntries(workspaceId: string, taskId: string): Promise<ProjectMemoryArchiveEntry[]> {
	try {
		const raw = await readFile(getWorkspaceArchivePath(workspaceId, taskId), "utf8");
		return parseArchiveLines(raw);
	} catch {
		return [];
	}
}

export async function listArchiveTaskIds(workspaceId: string): Promise<string[]> {
	try {
		const entries = await readdir(getWorkspaceArchiveDir(workspaceId));
		return entries.filter((name) => name.endsWith(".jsonl")).map((name) => name.slice(0, -".jsonl".length));
	} catch {
		return [];
	}
}

export async function clearArchive(workspaceId: string, taskId?: string): Promise<void> {
	if (taskId) {
		await rm(getWorkspaceArchivePath(workspaceId, taskId), { force: true });
		return;
	}
	await rm(getWorkspaceArchiveDir(workspaceId), { recursive: true, force: true });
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

async function trimArchiveIfLarge(workspaceId: string, taskId: string): Promise<void> {
	const path = getWorkspaceArchivePath(workspaceId, taskId);
	try {
		const info = await stat(path);
		if (info.size <= MAX_ARCHIVE_BYTES_PER_TASK) {
			return;
		}
		const raw = await readFile(path, "utf8");
		// Keep the most recent entries within the cap.
		const entries = parseArchiveLines(raw).slice(-200);
		await rm(path, { force: true });
		await appendFile(path, `${entries.map((entry) => JSON.stringify(entry)).join("\n")}\n`, "utf8");
	} catch {
		// Best effort.
	}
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
