// Where a handed-off task currently stands.
//
// The widget in the origin task's transcript shows a spinner while the follow-up runs and a
// green check when it is done, so it needs the target card's column and session state — facts the
// origin's browser never receives, because the runtime stream is workspace-scoped. This is the
// one resolver both the watch channel and the seed query use, so the two cannot disagree.
import type { RuntimeHandoffTaskStatus, RuntimeWorkspaceStateResponse } from "../core/api-contract";
import { getTaskColumnId } from "../core/task-board-mutations";

export function resolveHandoffTaskStatus(
	state: RuntimeWorkspaceStateResponse,
	workspaceId: string,
	taskId: string,
): RuntimeHandoffTaskStatus {
	const session = state.sessions[taskId] ?? null;
	return {
		taskId,
		workspaceId,
		column: getTaskColumnId(state.board, taskId),
		sessionState: session?.state ?? null,
		updatedAt: session?.updatedAt ?? 0,
	};
}

export function resolveHandoffTaskStatuses(
	state: RuntimeWorkspaceStateResponse,
	workspaceId: string,
	taskIds: string[],
): RuntimeHandoffTaskStatus[] {
	return taskIds.map((taskId) => resolveHandoffTaskStatus(state, workspaceId, taskId));
}

/** Stable signature so an unchanged snapshot never re-sends a frame. */
export function buildHandoffTaskStatusSignature(tasks: RuntimeHandoffTaskStatus[]): string {
	return tasks
		.map((task) => `${task.taskId}:${task.column ?? ""}:${task.sessionState ?? ""}:${task.updatedAt}`)
		.sort()
		.join("|");
}
