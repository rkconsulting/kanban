// The durable per-task time records for one project.
//
// One JSON file per repository, written under a lock, tolerant of a missing or hand-edited file.
// User time arrives as a coarse heartbeat (the client accumulates focused time and flushes it
// about once a minute), so the write rate is low and independent of the board size. Agent time is
// deliberately NOT stored here — it lives on the session summary, which is what the board already
// receives (see `agentTimeMs` in the API contract).
import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

import type {
	RuntimeTaskTimeManualEntry,
	RuntimeTaskTimeManualInput,
	RuntimeTaskTimePublish,
	RuntimeTaskTimeRecord,
	RuntimeTaskTimeReport,
} from "../core/api-contract";
import { runtimeTaskTimeRecordSchema } from "../core/api-contract";
import { lockedFileSystem } from "../fs/locked-file-system";
import { resolveTimeTrackingStorePath } from "./time-tracking-paths";

/**
 * A single client heartbeat may cover one coarse flush interval plus slack. Anything larger is a
 * suspended tab, a clock jump or a bug, and is dropped instead of booked.
 */
export const MAX_USER_TIME_DELTA_MS = 3 * 60 * 1000;
export const MAX_BEFORE_TASK_MS = 2 * 60 * 60 * 1000;
export const MANUAL_TIME_STEP_MS = 30 * 60 * 1000;

const storeFileSchema = z.object({
	version: z.literal(1).default(1),
	tasks: z.record(z.string(), runtimeTaskTimeRecordSchema).default({}),
});

export type TimeTrackingStoreFile = z.infer<typeof storeFileSchema>;

export function createEmptyTaskTimeRecord(taskId: string, at: number = Date.now()): RuntimeTaskTimeRecord {
	return {
		taskId,
		userMs: 0,
		beforeTaskMs: 0,
		manual: [],
		reports: [],
		published: [],
		finalizedAt: null,
		updatedAt: at,
	};
}

export async function loadTimeTrackingStore(repoPath: string): Promise<TimeTrackingStoreFile> {
	let raw: string;
	try {
		raw = await readFile(resolveTimeTrackingStorePath(repoPath), "utf8");
	} catch {
		return { version: 1, tasks: {} };
	}
	try {
		const parsed = storeFileSchema.safeParse(JSON.parse(raw));
		return parsed.success ? parsed.data : { version: 1, tasks: {} };
	} catch {
		// A corrupt store must never break a task's session or the dialog; start clean.
		return { version: 1, tasks: {} };
	}
}

export async function readTaskTimeRecord(repoPath: string, taskId: string): Promise<RuntimeTaskTimeRecord> {
	const store = await loadTimeTrackingStore(repoPath);
	return store.tasks[taskId] ?? createEmptyTaskTimeRecord(taskId);
}

/**
 * Locked read-modify-write of one task's record. The mutator receives the current record and
 * returns the next one; it must not touch anything else in the file.
 */
export async function mutateTaskTimeRecord(
	repoPath: string,
	taskId: string,
	mutate: (current: RuntimeTaskTimeRecord) => RuntimeTaskTimeRecord,
): Promise<RuntimeTaskTimeRecord> {
	const path = resolveTimeTrackingStorePath(repoPath);
	await mkdir(dirname(path), { recursive: true });
	let next = createEmptyTaskTimeRecord(taskId);
	await lockedFileSystem.withLock({ path, type: "file" }, async () => {
		const store = await loadTimeTrackingStore(repoPath);
		const current = store.tasks[taskId] ?? createEmptyTaskTimeRecord(taskId);
		next = mutate(current);
		store.tasks[taskId] = next;
		await lockedFileSystem.writeJsonFileAtomic(path, store, { lock: null });
	});
	return next;
}

/** Adds a clamped focused-time delta. Returns the record's new user total. */
export async function recordTaskUserTime(repoPath: string, taskId: string, deltaMs: number): Promise<number> {
	const delta = Number.isFinite(deltaMs) ? Math.trunc(deltaMs) : 0;
	if (delta <= 0) {
		return (await readTaskTimeRecord(repoPath, taskId)).userMs;
	}
	const clamped = Math.min(delta, MAX_USER_TIME_DELTA_MS);
	const record = await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		userMs: current.userMs + clamped,
		updatedAt: Date.now(),
	}));
	return record.userMs;
}

export async function recordTaskBeforeTaskTime(
	repoPath: string,
	taskId: string,
	ms: number,
): Promise<RuntimeTaskTimeRecord> {
	const clamped = Number.isFinite(ms) ? Math.max(0, Math.min(Math.trunc(ms), MAX_BEFORE_TASK_MS)) : 0;
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		// The dialog can be reopened; the larger (first) measurement wins rather than doubling up.
		beforeTaskMs: Math.max(current.beforeTaskMs, clamped),
		updatedAt: Date.now(),
	}));
}

function normalizeManualEntry(input: RuntimeTaskTimeManualInput, at: number): RuntimeTaskTimeManualEntry {
	const steps = Math.max(1, Math.round(input.ms / MANUAL_TIME_STEP_MS));
	const label = input.label?.trim() ?? "";
	return {
		id: `manual-${at.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
		kind: input.kind,
		label: label.length > 0 ? label : null,
		ms: steps * MANUAL_TIME_STEP_MS,
		at,
	};
}

/** Replaces the task's manual positions (30-minute steps). */
export async function saveTaskManualEntries(
	repoPath: string,
	taskId: string,
	entries: RuntimeTaskTimeManualInput[],
): Promise<RuntimeTaskTimeRecord> {
	const at = Date.now();
	const manual = entries.map((entry) => normalizeManualEntry(entry, at));
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		manual,
		updatedAt: at,
	}));
}

/** Appends a generated report and marks the task finalized. */
export async function saveTaskTimeReport(
	repoPath: string,
	taskId: string,
	report: RuntimeTaskTimeReport,
): Promise<RuntimeTaskTimeRecord> {
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		reports: [...current.reports, report].slice(-5),
		finalizedAt: report.generatedAt,
		updatedAt: report.generatedAt,
	}));
}

/**
 * Records that a report went to an external system. Bounded on purpose: the list is a receipt for
 * "these hours are already logged somewhere", not an audit log — the newest few are enough, and a
 * task record must not grow without limit.
 */
export async function saveTaskTimePublish(
	repoPath: string,
	taskId: string,
	publish: RuntimeTaskTimePublish,
): Promise<RuntimeTaskTimeRecord> {
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		published: [...current.published, publish].slice(-5),
		updatedAt: publish.at,
	}));
}

/** The newest report, for the readout and for "the app knows this task is done". */
export function resolveLatestTaskTimeReport(record: RuntimeTaskTimeRecord): RuntimeTaskTimeReport | null {
	return record.reports.length > 0 ? (record.reports[record.reports.length - 1] ?? null) : null;
}
