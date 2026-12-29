// The durable per-task time records for one project.
//
// One JSON file per repository, written under a lock, tolerant of a missing or hand-edited file.
// Focused time arrives as a coarse heartbeat (the client accumulates and flushes about once a
// minute), so the write rate is low and independent of the board size. The agent's total is
// mirrored here from the session summary at each settled turn, because `sessions.json` is written
// from the browser's copy of the board state and is not durable evidence on its own.
import { mkdir, readFile } from "node:fs/promises";
import { dirname } from "node:path";
import { z } from "zod";

import type {
	RuntimeTaskFocusGapVerdict,
	RuntimeTaskFocusSession,
	RuntimeTaskTimeManualEntry,
	RuntimeTaskTimeManualInput,
	RuntimeTaskTimePublish,
	RuntimeTaskTimeRecord,
	RuntimeTaskTimeReport,
} from "../core/api-contract";
import { runtimeTaskTimeRecordSchema } from "../core/api-contract";
import { lockedFileSystem } from "../fs/locked-file-system";
import { resolveTimeTrackingStorePath } from "./time-tracking-paths";
import { migrateLegacyStoreFile } from "./time-tracking-store-migration";

/**
 * A single client heartbeat may cover one coarse flush interval plus slack. Anything larger is a
 * suspended tab, a clock jump or a bug, and is dropped instead of booked.
 */
export const MAX_FOCUS_TIME_DELTA_MS = 30 * 60 * 1000;
/** Mirrors `MAX_TURN_CONTRIBUTION_MS`: a suspended machine must not become a day of agent time. */
export const MAX_AGENT_TIME_DELTA_MS = 6 * 60 * 60 * 1000;
export const MANUAL_TIME_STEP_MS = 30 * 60 * 1000;
/** Only the newest sessions describe how the task went, not last month's. */
export const MAX_FOCUS_SESSIONS = 100;
export const MAX_FOCUS_GAP_VERDICTS = 200;
/** An estimate the agent may give for the work before / after the task. */
export const MAX_TIME_ESTIMATE_MS = 4 * 60 * 60 * 1000;

const storeFileSchema = z.object({
	version: z.literal(1).default(1),
	tasks: z.record(z.string(), runtimeTaskTimeRecordSchema).default({}),
});

export type TimeTrackingStoreFile = z.infer<typeof storeFileSchema>;

export function createEmptyTaskTimeRecord(taskId: string, at: number = Date.now()): RuntimeTaskTimeRecord {
	return {
		taskId,
		agentTimeMs: 0,
		timeFocussedMs: 0,
		focusSessions: [],
		focusGapVerdicts: [],
		estimatedPreMs: null,
		estimatedPostMs: null,
		estimatedReason: null,
		doneAt: null,
		manual: [],
		reports: [],
		published: [],
		reportGeneratingSince: null,
		reportError: null,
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
		const parsed = storeFileSchema.safeParse(migrateLegacyStoreFile(JSON.parse(raw)));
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

/** Adds a clamped focused-time delta (and the session it belongs to). Returns the new record. */
export async function recordTaskFocusTime(
	repoPath: string,
	taskId: string,
	input: { deltaMs: number; session?: RuntimeTaskFocusSession },
): Promise<RuntimeTaskTimeRecord> {
	const delta = Number.isFinite(input.deltaMs) ? Math.trunc(input.deltaMs) : 0;
	if (delta <= 0 && !input.session) {
		return await readTaskTimeRecord(repoPath, taskId);
	}
	const clamped = Math.max(0, Math.min(delta, MAX_FOCUS_TIME_DELTA_MS));
	const session = input.session;
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		timeFocussedMs: current.timeFocussedMs + clamped,
		focusSessions: session ? upsertFocusSession(current.focusSessions, session) : current.focusSessions,
		updatedAt: Date.now(),
	}));
}

/** Appends a session, or extends the one with the same id (one viewer mount = one session). */
function upsertFocusSession(
	sessions: readonly RuntimeTaskFocusSession[],
	session: RuntimeTaskFocusSession,
): RuntimeTaskFocusSession[] {
	const next = sessions.some((entry) => entry.id === session.id)
		? sessions.map((entry) =>
				entry.id === session.id ? { ...entry, startedAt: session.startedAt, endedAt: session.endedAt } : entry,
			)
		: [...sessions, session];
	return next.slice(-MAX_FOCUS_SESSIONS);
}

/** Adds a settled turn's agent time, mirrored from the session summary. */
export async function recordTaskAgentTime(repoPath: string, taskId: string, deltaMs: number): Promise<number> {
	const delta = Number.isFinite(deltaMs) ? Math.trunc(deltaMs) : 0;
	if (delta <= 0) {
		return (await readTaskTimeRecord(repoPath, taskId)).agentTimeMs;
	}
	const clamped = Math.min(delta, MAX_AGENT_TIME_DELTA_MS);
	const record = await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		agentTimeMs: current.agentTimeMs + clamped,
		updatedAt: Date.now(),
	}));
	return record.agentTimeMs;
}

/** Remembers the judge's answer for one gap, so the same gap is never asked about twice. */
export async function saveTaskFocusGapVerdict(
	repoPath: string,
	taskId: string,
	verdict: RuntimeTaskFocusGapVerdict,
): Promise<RuntimeTaskTimeRecord> {
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => {
		if (current.focusGapVerdicts.some((entry) => entry.key === verdict.key)) {
			return current;
		}
		return {
			...current,
			focusGapVerdicts: [...current.focusGapVerdicts, verdict].slice(-MAX_FOCUS_GAP_VERDICTS),
			updatedAt: verdict.at,
		};
	});
}

/** Stores the agent's pre-/post-task estimate. A missing value leaves the bucket unestimated. */
export async function recordTaskTimeEstimate(
	repoPath: string,
	taskId: string,
	input: { preMs: number | null; postMs: number | null; reason: string | null },
): Promise<RuntimeTaskTimeRecord> {
	const clamp = (value: number | null): number | null => {
		if (value === null || !Number.isFinite(value)) {
			return null;
		}
		return Math.max(0, Math.min(Math.trunc(value), MAX_TIME_ESTIMATE_MS));
	};
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		estimatedPreMs: clamp(input.preMs) ?? current.estimatedPreMs,
		estimatedPostMs: clamp(input.postMs) ?? current.estimatedPostMs,
		estimatedReason: input.reason?.trim() ? input.reason.trim() : current.estimatedReason,
		updatedAt: Date.now(),
	}));
}

/** Stamps when the card first reached Done; the first stamp wins, so it is the completion moment. */
export async function recordTaskDoneAt(repoPath: string, taskId: string, at: number): Promise<void> {
	await mutateTaskTimeRecord(repoPath, taskId, (current) =>
		current.doneAt === null ? { ...current, doneAt: at, updatedAt: at } : current,
	);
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

/** Appends a generated report; the newest one is what the dialog shows. */
export async function saveTaskTimeReport(
	repoPath: string,
	taskId: string,
	report: RuntimeTaskTimeReport,
): Promise<RuntimeTaskTimeRecord> {
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		reports: [...current.reports, report].slice(-5),
		reportGeneratingSince: null,
		reportError: null,
		updatedAt: report.generatedAt,
	}));
}

/** Marks a report generation as running (`since`) or finished (`null`), and records a failure. */
export async function setTaskReportGenerating(
	repoPath: string,
	taskId: string,
	since: number | null,
	error: string | null = null,
): Promise<RuntimeTaskTimeRecord> {
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => ({
		...current,
		reportGeneratingSince: since,
		reportError: error,
		updatedAt: since ?? Date.now(),
	}));
}

/** Replaces the text of the current report with a manual edit. Returns the new record. */
export async function saveTaskTimeReportText(
	repoPath: string,
	taskId: string,
	markdown: string,
): Promise<RuntimeTaskTimeRecord> {
	const at = Date.now();
	return await mutateTaskTimeRecord(repoPath, taskId, (current) => {
		const latest = current.reports[current.reports.length - 1];
		if (!latest) {
			return current;
		}
		const edited: RuntimeTaskTimeReport = { ...latest, markdown, editedAt: at };
		return {
			...current,
			reports: [...current.reports.slice(0, -1), edited],
			updatedAt: at,
		};
	});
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
