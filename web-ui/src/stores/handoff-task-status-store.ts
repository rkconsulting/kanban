// Live position of handed-off tasks, for the `task_handoff` widget.
//
// The frame arrives on the app's single runtime stream, but the state is kept out of the
// workspace reducer: a handoff target lives in another project, so folding it into the board
// would mix two workspaces. A small store keyed by task id is what the widget subscribes to, and
// a frame for an unrelated task only bumps a counter.
import { useSyncExternalStore } from "react";

import type { RuntimeHandoffTaskStatus } from "@/runtime/types";

export type HandoffTaskStatusEntry = RuntimeHandoffTaskStatus;

let statusesByTaskId = new Map<string, HandoffTaskStatusEntry>();
let revision = 0;
const listeners = new Set<() => void>();

function notify(): void {
	revision += 1;
	for (const listener of listeners) {
		listener();
	}
}

function subscribe(listener: () => void): () => void {
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

function getSnapshot(): number {
	return revision;
}

function isSameEntry(left: HandoffTaskStatusEntry | undefined, right: HandoffTaskStatusEntry): boolean {
	return (
		left !== undefined &&
		left.workspaceId === right.workspaceId &&
		left.column === right.column &&
		left.sessionState === right.sessionState &&
		left.updatedAt === right.updatedAt
	);
}

/** Merge one frame. Unchanged entries do not re-render anything. */
export function ingestHandoffTaskStatuses(entries: HandoffTaskStatusEntry[]): void {
	let changed = false;
	for (const entry of entries) {
		if (isSameEntry(statusesByTaskId.get(entry.taskId), entry)) {
			continue;
		}
		statusesByTaskId.set(entry.taskId, entry);
		changed = true;
	}
	if (changed) {
		notify();
	}
}

export function getHandoffTaskStatus(taskId: string): HandoffTaskStatusEntry | null {
	return statusesByTaskId.get(taskId) ?? null;
}

/** Test seam: the store outlives a component. */
export function resetHandoffTaskStatusStore(): void {
	statusesByTaskId = new Map();
	notify();
}

export function useHandoffTaskStatusRevision(): number {
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
