// Consumption watermarks for the local raw history archive.
//
// The archive is permanent, so a consumer must never delete what it read. It
// instead remembers how far it got per task, which makes every pass idempotent
// and keeps the raw history available for search and for a second consumer.
import { readFile } from "node:fs/promises";
import { lockedFileSystem } from "../fs/locked-file-system";
import type { ArchiveWatermark } from "./project-memory-archive";
import { getWorkspaceArchiveStatePath } from "./project-memory-paths";

const STATE_VERSION = 1;

export interface ArchiveConsumptionState {
	version: number;
	/** Task id -> how much of that task's archive has been consumed. */
	consumed: Record<string, ArchiveWatermark>;
}

function createEmptyState(): ArchiveConsumptionState {
	return { version: STATE_VERSION, consumed: {} };
}

function normalizeWatermark(raw: unknown): ArchiveWatermark | null {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return null;
	}
	const record = raw as Record<string, unknown>;
	const file = typeof record.file === "string" ? record.file.trim() : "";
	const entries = typeof record.entries === "number" ? Math.floor(record.entries) : -1;
	if (!file || !Number.isFinite(entries) || entries < 0) {
		return null;
	}
	return { file, entries };
}

/** Sanitizes an untrusted `archive-state.json`. */
export function normalizeArchiveConsumptionState(raw: unknown): ArchiveConsumptionState {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return createEmptyState();
	}
	const record = raw as Record<string, unknown>;
	const consumedRaw = record.consumed;
	if (!consumedRaw || typeof consumedRaw !== "object" || Array.isArray(consumedRaw)) {
		return createEmptyState();
	}
	const consumed: Record<string, ArchiveWatermark> = {};
	for (const [taskId, value] of Object.entries(consumedRaw as Record<string, unknown>)) {
		const watermark = normalizeWatermark(value);
		if (watermark) {
			consumed[taskId] = watermark;
		}
	}
	return { version: STATE_VERSION, consumed };
}

export async function loadArchiveConsumption(workspaceId: string): Promise<ArchiveConsumptionState> {
	try {
		const raw = await readFile(getWorkspaceArchiveStatePath(workspaceId), "utf8");
		return normalizeArchiveConsumptionState(JSON.parse(raw));
	} catch {
		return createEmptyState();
	}
}

export async function saveArchiveConsumption(workspaceId: string, state: ArchiveConsumptionState): Promise<void> {
	await lockedFileSystem.writeJsonFileAtomic(
		getWorkspaceArchiveStatePath(workspaceId),
		normalizeArchiveConsumptionState(state),
		{ lock: null },
	);
}

export function getArchiveWatermark(state: ArchiveConsumptionState, taskId: string): ArchiveWatermark | null {
	return state.consumed[taskId] ?? null;
}

/** Drops watermarks for tasks whose archive was pruned, so they re-read. */
export function removeArchiveWatermarks(
	state: ArchiveConsumptionState,
	taskIds: readonly string[],
): ArchiveConsumptionState {
	if (taskIds.length === 0) {
		return state;
	}
	const consumed = { ...state.consumed };
	let changed = false;
	for (const taskId of taskIds) {
		if (consumed[taskId] === undefined) {
			continue;
		}
		delete consumed[taskId];
		changed = true;
	}
	return changed ? { version: STATE_VERSION, consumed } : state;
}

/** Immutable update, so callers can keep the pre-pass state for a retry. */
export function applyArchiveWatermarks(
	state: ArchiveConsumptionState,
	watermarks: ReadonlyArray<{ taskId: string; watermark: ArchiveWatermark }>,
): ArchiveConsumptionState {
	if (watermarks.length === 0) {
		return state;
	}
	const consumed = { ...state.consumed };
	for (const { taskId, watermark } of watermarks) {
		consumed[taskId] = watermark;
	}
	return { version: STATE_VERSION, consumed };
}
