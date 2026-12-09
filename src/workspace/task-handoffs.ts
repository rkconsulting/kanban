// Cross-project handoffs: which task in another project blocks this one.
//
// A board dependency edge cannot express this. `addTaskDependency` resolves both tasks against
// the same board, so a follow-up filed in another project has no edge to live on. This
// machine-local record is that edge - it is what lets Kanban send the user to the blocking
// task and back to the origin when it lands.
//
// Stored outside any repository (`~/.cline/kanban/task-handoffs/`) because a handoff is local
// task state, not something to commit. Mirrors `linked-checkout-optins.ts`.
//
// A record is written when the follow-up is filed and says nothing about liveness: whether the
// origin still needs the follow-up is a question for the board that reads it.
import { readdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

import { lockedFileSystem } from "../fs/locked-file-system";
import { KANBAN_RUNTIME_HOME_DIR_NAME, normalizeTaskIdForWorktreePath } from "./task-worktree-path";

const TASK_HANDOFFS_DIR_NAME = "task-handoffs";
const TASK_HANDOFFS_FILE_SUFFIX = ".json";

export interface TaskHandoffRecord {
	/** Task that filed the follow-up; it waits for `targetTaskId`. */
	originTaskId: string;
	/** Main checkout of the origin's project. */
	originProjectPath: string;
	targetTaskId: string;
	/** Main checkout of the project the follow-up was filed in. */
	targetProjectPath: string;
	createdAt: number;
}

export function getTaskHandoffsDirPath(): string {
	return join(homedir(), KANBAN_RUNTIME_HOME_DIR_NAME, TASK_HANDOFFS_DIR_NAME);
}

function getTaskHandoffPath(originTaskId: string, targetTaskId: string): string {
	const origin = normalizeTaskIdForWorktreePath(originTaskId);
	const target = normalizeTaskIdForWorktreePath(targetTaskId);
	return join(getTaskHandoffsDirPath(), `${origin}__${target}${TASK_HANDOFFS_FILE_SUFFIX}`);
}

function readString(record: Record<string, unknown>, key: string): string {
	const value = record[key];
	return typeof value === "string" ? value.trim() : "";
}

function parseTaskHandoff(value: unknown): TaskHandoffRecord | null {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return null;
	}
	const record = value as Record<string, unknown>;
	const originTaskId = readString(record, "originTaskId");
	const targetTaskId = readString(record, "targetTaskId");
	if (!originTaskId || !targetTaskId || originTaskId === targetTaskId) {
		return null;
	}
	const createdAt = typeof record.createdAt === "number" && Number.isFinite(record.createdAt) ? record.createdAt : 0;
	return {
		originTaskId,
		originProjectPath: readString(record, "originProjectPath"),
		targetTaskId,
		targetProjectPath: readString(record, "targetProjectPath"),
		createdAt,
	};
}

export async function writeTaskHandoff(record: TaskHandoffRecord): Promise<TaskHandoffRecord> {
	const normalized = parseTaskHandoff(record);
	if (!normalized) {
		throw new Error("A handoff needs an origin task and a different target task.");
	}
	await lockedFileSystem.writeJsonFileAtomic(
		getTaskHandoffPath(normalized.originTaskId, normalized.targetTaskId),
		normalized,
		{ lock: null },
	);
	return normalized;
}

/** Every stored handoff. Unreadable records are skipped rather than failing the listing. */
export async function readTaskHandoffs(): Promise<TaskHandoffRecord[]> {
	let entries: string[];
	try {
		entries = await readdir(getTaskHandoffsDirPath());
	} catch {
		return [];
	}
	const records: TaskHandoffRecord[] = [];
	for (const entry of entries) {
		if (!entry.endsWith(TASK_HANDOFFS_FILE_SUFFIX)) {
			continue;
		}
		try {
			const parsed = parseTaskHandoff(JSON.parse(await readFile(join(getTaskHandoffsDirPath(), entry), "utf8")));
			if (parsed) {
				records.push(parsed);
			}
		} catch {
			// An unreadable record is skipped rather than failing the listing.
		}
	}
	return records.sort((left, right) => left.createdAt - right.createdAt);
}

/** Handoffs this task filed: the follow-ups it is waiting for. */
export async function readTaskHandoffsForOrigin(taskId: string): Promise<TaskHandoffRecord[]> {
	const normalized = normalizeTaskIdForWorktreePath(taskId);
	return (await readTaskHandoffs()).filter((record) => record.originTaskId === normalized);
}

/** Handoffs filed by another task that this task answers. */
export async function readTaskHandoffsForTarget(taskId: string): Promise<TaskHandoffRecord[]> {
	const normalized = normalizeTaskIdForWorktreePath(taskId);
	return (await readTaskHandoffs()).filter((record) => record.targetTaskId === normalized);
}

/** Drop every record touching a task, so a deleted task cannot keep pointing at a partner. */
export async function deleteTaskHandoffsForTask(taskId: string): Promise<void> {
	const normalized = normalizeTaskIdForWorktreePath(taskId);
	const records = (await readTaskHandoffs()).filter(
		(record) => record.originTaskId === normalized || record.targetTaskId === normalized,
	);
	await Promise.all(
		records.map((record) =>
			rm(getTaskHandoffPath(record.originTaskId, record.targetTaskId), { force: true }).catch(() => null),
		),
	);
}
