// File layout and rotation for the local raw history archive.
//
// A task's archive is an active JSONL file that seals into `<taskId>~<n>.jsonl`
// once it reaches the rotation threshold. Sealed files are never rewritten, which
// is what makes a `{ file, entries }` consumption watermark sound — truncating or
// reordering a file would shift every entry index under a consumer that already
// read part of it.
import { readdir, rename, stat } from "node:fs/promises";
import { join } from "node:path";
import { getWorkspaceArchiveDir, getWorkspaceArchivePath, normalizeArchiveTaskId } from "./project-memory-paths";

export const ARCHIVE_EXTENSION = ".jsonl";
export const SEALED_SEPARATOR = "~";

const ARCHIVE_LOCK_FILENAME = ".archive.lock";

export function getArchiveLockRequest(workspaceId: string) {
	const dir = getWorkspaceArchiveDir(workspaceId);
	return {
		path: dir,
		type: "directory" as const,
		lockfilePath: join(dir, ARCHIVE_LOCK_FILENAME),
	};
}

export function getActiveArchiveFileName(taskId: string): string {
	return `${normalizeArchiveTaskId(taskId)}${ARCHIVE_EXTENSION}`;
}

export function getSealedArchiveFileName(taskId: string, sealIndex: number): string {
	return `${normalizeArchiveTaskId(taskId)}${SEALED_SEPARATOR}${sealIndex}${ARCHIVE_EXTENSION}`;
}

/**
 * `null` for a name that is not an archive file. `sealIndex` is `null` for the
 * active file and the rotation number for a sealed one.
 */
export function parseArchiveFileName(fileName: string): { taskId: string; sealIndex: number | null } | null {
	if (!fileName.endsWith(ARCHIVE_EXTENSION)) {
		return null;
	}
	const base = fileName.slice(0, -ARCHIVE_EXTENSION.length);
	const separator = base.lastIndexOf(SEALED_SEPARATOR);
	if (separator < 0) {
		return base.length > 0 ? { taskId: base, sealIndex: null } : null;
	}
	const sealIndex = Number.parseInt(base.slice(separator + 1), 10);
	const taskId = base.slice(0, separator);
	if (!taskId || !Number.isInteger(sealIndex) || sealIndex < 1) {
		return null;
	}
	return { taskId, sealIndex };
}

/** A task's archive files in read order: sealed files oldest-first, active last. */
export async function listArchiveFileNames(workspaceId: string, taskId: string): Promise<string[]> {
	const safeTaskId = normalizeArchiveTaskId(taskId);
	let names: string[];
	try {
		names = await readdir(getWorkspaceArchiveDir(workspaceId));
	} catch {
		return [];
	}
	const matching: Array<{ fileName: string; sealIndex: number | null }> = [];
	for (const fileName of names) {
		const parsed = parseArchiveFileName(fileName);
		if (parsed && parsed.taskId === safeTaskId) {
			matching.push({ fileName, sealIndex: parsed.sealIndex });
		}
	}
	matching.sort(
		(left, right) => (left.sealIndex ?? Number.MAX_SAFE_INTEGER) - (right.sealIndex ?? Number.MAX_SAFE_INTEGER),
	);
	return matching.map((entry) => entry.fileName);
}

/** Seals the active file once it outgrows the rotation threshold. */
export async function sealActiveFileIfFull(workspaceId: string, taskId: string, maxActiveBytes: number): Promise<void> {
	const activePath = getWorkspaceArchivePath(workspaceId, taskId);
	if ((await readFileSize(activePath)) <= maxActiveBytes) {
		return;
	}
	const nextIndex = (await listArchiveFileNames(workspaceId, taskId)).reduce((highest, fileName) => {
		const parsed = parseArchiveFileName(fileName);
		return parsed?.sealIndex ? Math.max(highest, parsed.sealIndex) : highest;
	}, 0);
	await rename(activePath, join(getWorkspaceArchiveDir(workspaceId), getSealedArchiveFileName(taskId, nextIndex + 1)));
}

async function readFileSize(path: string): Promise<number> {
	try {
		return (await stat(path)).size;
	} catch {
		return 0;
	}
}
