// Who is watching which handed-off task, and how to read their status.
//
// The origin task's browser only subscribes to its own workspace, so the runtime has to push
// changes for the target cards deliberately. A client registers the targets of its handoffs
// (`watchTasks`) and the hub then includes those tasks in a global frame whenever their workspace
// changes — no polling, and nothing is pushed for a task nobody displays.
//
// The watch set is in memory on purpose: it is a display interest, worth 30 minutes at most, and
// a restart simply means the widget re-registers when it mounts again.
import type { RuntimeHandoffTaskStatus } from "../core/api-contract";
import { findWorkspaceIdForRepoPath } from "../workspace/linked-project-links";
import { resolveHandoffTaskStatuses } from "../workspace/task-handoff-status";
import { readTaskHandoffsForOrigin } from "../workspace/task-handoffs";
import { loadWorkspaceState } from "./workspace-state";

const HANDOFF_TASK_WATCH_TTL_MS = 30 * 60 * 1000;

export interface HandoffTaskWatch {
	taskId: string;
	workspaceId: string;
	projectPath: string;
	watchedAt: number;
}

const watchesByTaskId = new Map<string, HandoffTaskWatch>();

export function registerHandoffTaskWatches(
	entries: Array<Omit<HandoffTaskWatch, "watchedAt">>,
	now = Date.now(),
): void {
	for (const entry of entries) {
		watchesByTaskId.set(entry.taskId, { ...entry, watchedAt: now });
	}
}

function prune(now: number): void {
	for (const [taskId, watch] of watchesByTaskId) {
		if (now - watch.watchedAt > HANDOFF_TASK_WATCH_TTL_MS) {
			watchesByTaskId.delete(taskId);
		}
	}
}

/** Watched tasks living in this workspace, pruned of expired entries. */
export function listHandoffTaskWatchesForWorkspace(workspaceId: string, now = Date.now()): HandoffTaskWatch[] {
	prune(now);
	return Array.from(watchesByTaskId.values()).filter((watch) => watch.workspaceId === workspaceId);
}

/** Drop a task's watch; the cleanup seam for a deleted or trashed task. */
export function clearHandoffTaskWatchesForTask(taskId: string): void {
	watchesByTaskId.delete(taskId);
}

/** Test seam: the registry is process state. */
export function resetHandoffTaskWatches(): void {
	watchesByTaskId.clear();
}

interface ResolvedHandoffTarget {
	taskId: string;
	workspaceId: string;
	projectPath: string;
}

async function resolveHandoffTargets(originTaskId: string): Promise<ResolvedHandoffTarget[]> {
	const records = await readTaskHandoffsForOrigin(originTaskId);
	const targets: ResolvedHandoffTarget[] = [];
	for (const record of records) {
		// A record points at a path, and only a registered project has a board to read. A
		// missing project is not an error: the target was unregistered, so nothing to show.
		const workspaceId = await findWorkspaceIdForRepoPath(record.targetProjectPath);
		if (!workspaceId) {
			continue;
		}
		targets.push({ taskId: record.targetTaskId, workspaceId, projectPath: record.targetProjectPath });
	}
	return targets;
}

async function readStatuses(targets: ResolvedHandoffTarget[]): Promise<RuntimeHandoffTaskStatus[]> {
	const targetsByProjectPath = new Map<string, ResolvedHandoffTarget[]>();
	for (const target of targets) {
		const list = targetsByProjectPath.get(target.projectPath) ?? [];
		list.push(target);
		targetsByProjectPath.set(target.projectPath, list);
	}
	const statuses: RuntimeHandoffTaskStatus[] = [];
	for (const [projectPath, projectTargets] of targetsByProjectPath) {
		try {
			const state = await loadWorkspaceState(projectPath);
			const workspaceId = projectTargets[0]?.workspaceId ?? "";
			statuses.push(
				...resolveHandoffTaskStatuses(
					state,
					workspaceId,
					projectTargets.map((target) => target.taskId),
				),
			);
		} catch {
			// A project that cannot be read right now simply reports nothing; the next change
			// (or the widget's next seed) re-reads it.
		}
	}
	return statuses;
}

/** Register this origin's targets and return their current status, for a widget's mount. */
export async function watchHandoffTargets(originTaskId: string): Promise<RuntimeHandoffTaskStatus[]> {
	const targets = await resolveHandoffTargets(originTaskId);
	registerHandoffTaskWatches(targets);
	return await readStatuses(targets);
}

/** Current status without touching the watch set (a reconnecting seed). */
export async function readHandoffTaskStatuses(originTaskId: string): Promise<RuntimeHandoffTaskStatus[]> {
	return await readStatuses(await resolveHandoffTargets(originTaskId));
}
