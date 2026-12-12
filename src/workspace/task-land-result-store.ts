// The most recent land result, per task.
//
// `kanban task land` is only the client: the land runs inside the runtime, so a caller that is
// killed mid-request - an agent shell cuts commands off at 30 s - loses the outcome even though the
// land finished. Recording it here is what lets `kanban task land --status` answer "did my land
// work?" without running a second land, which would only wait on its own lock.
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import type { RuntimeTaskLandResponse } from "../core/api-contract";
import { reportRuntimeWarning } from "../core/runtime-logger";
import { lockedFileSystem } from "../fs/locked-file-system";
import { getRuntimeHomePath } from "../state/workspace-state";
import type { TaskLandReport } from "./task-land-report";
import { normalizeTaskIdForWorktreePath } from "./task-worktree-path";

const TASK_LAND_RESULTS_DIR_NAME = "task-land-results";
const TASK_LAND_RESULT_FILE_SUFFIX = ".json";

export interface TaskLandResultRecord {
	taskId: string;
	/** Epoch ms of the land this record describes. */
	recordedAt: number;
	result: RuntimeTaskLandResponse;
	/** The agent-written sections, when the landing came through the `task_land` tool. */
	report?: TaskLandReport;
}

function resolveTaskLandResultPath(taskId: string): string {
	return join(
		getRuntimeHomePath(),
		TASK_LAND_RESULTS_DIR_NAME,
		`${normalizeTaskIdForWorktreePath(taskId)}${TASK_LAND_RESULT_FILE_SUFFIX}`,
	);
}

/**
 * Record a land's response so a caller that never received it can still read it.
 *
 * Failing to record must never fail the land: the work is already committed and pushed by then, so
 * this reports a warning and returns.
 */
export async function recordTaskLandResult(result: RuntimeTaskLandResponse, report?: TaskLandReport): Promise<void> {
	const record: TaskLandResultRecord = {
		taskId: result.taskId,
		recordedAt: Date.now(),
		result,
		...(report ? { report } : {}),
	};
	try {
		await lockedFileSystem.writeJsonFileAtomic(resolveTaskLandResultPath(result.taskId), record);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		reportRuntimeWarning(`could not record the land result for ${result.taskId}: ${message}`);
	}
}

export async function readTaskLandResult(taskId: string): Promise<TaskLandResultRecord | null> {
	try {
		const raw = await readFile(resolveTaskLandResultPath(taskId), "utf8");
		const parsed = JSON.parse(raw) as TaskLandResultRecord;
		return parsed && typeof parsed === "object" && parsed.result ? parsed : null;
	} catch {
		return null;
	}
}
