// Starting a backlog task: ensure its worktree, start its session, move the card.
//
// `kanban task start` and the `task_handoff` tool's auto-start need exactly the same three steps,
// and a second copy is how one of them ends up starting a session without moving the card (or
// moving a card with no session). Both go through the runtime's own tRPC endpoints, which is what
// lets a task start in *another* project: the request carries the target workspace id.
import type { RuntimeBoardCard, RuntimeBoardColumnId, RuntimeWorkspaceStateResponse } from "../core/api-contract";
import { getTaskColumnId, moveTaskToColumn } from "../core/task-board-mutations";
import {
	createRuntimeTrpcClient,
	ensureRuntimeWorkspace,
	resolveWorkspaceRepoPath,
	updateRuntimeWorkspaceState,
} from "./task-board-client";

export interface StartTaskInput {
	/** Directory the project path resolves against (the task worktree or the CLI's cwd). */
	cwd: string;
	taskId: string;
	/** Target project, absolute or relative to `cwd`; defaults to the cwd's project. */
	projectPath?: string;
}

export interface StartTaskResult {
	ok: true;
	workspacePath: string;
	/** False when the card was already in progress (nothing moved). */
	moved: boolean;
	/** False when a running session already existed. */
	sessionStarted: boolean;
	task: Pick<RuntimeBoardCard, "id" | "prompt"> & { column: RuntimeBoardColumnId; workspacePath: string };
}

function findTaskInState(state: RuntimeWorkspaceStateResponse, taskId: string): RuntimeBoardCard | null {
	for (const column of state.board.columns) {
		const task = column.cards.find((candidate) => candidate.id === taskId);
		if (task) {
			return task;
		}
	}
	return null;
}

/**
 * Start one task. Throws when the card cannot start (missing, in review, or Done) so the caller
 * reports a real reason instead of a silent no-op.
 */
export async function startTaskInProject(input: StartTaskInput): Promise<StartTaskResult> {
	const workspaceRepoPath = await resolveWorkspaceRepoPath(input.projectPath, input.cwd);
	const workspaceId = await ensureRuntimeWorkspace(workspaceRepoPath);
	const runtimeClient = createRuntimeTrpcClient(workspaceId);
	const runtimeState = await runtimeClient.workspace.getState.query();
	const fromColumnId = getTaskColumnId(runtimeState.board, input.taskId);
	if (!fromColumnId) {
		throw new Error(`Task "${input.taskId}" was not found in workspace ${workspaceRepoPath}.`);
	}
	if (fromColumnId !== "backlog" && fromColumnId !== "in_progress") {
		throw new Error(
			`Task "${input.taskId}" is in "${fromColumnId}" and can only be started from backlog or in_progress.`,
		);
	}
	const task = findTaskInState(runtimeState, input.taskId);
	if (!task) {
		throw new Error(`Task "${input.taskId}" could not be resolved.`);
	}

	const existingSession = runtimeState.sessions[task.id] ?? null;
	const sessionStarted = !existingSession || existingSession.state !== "running";
	if (sessionStarted) {
		const ensured = await runtimeClient.workspace.ensureWorktree.mutate({
			taskId: task.id,
			baseRef: task.baseRef,
		});
		if (!ensured.ok) {
			throw new Error(ensured.error ?? "Could not ensure task worktree.");
		}
		const started = await runtimeClient.runtime.startTaskSession.mutate({
			taskId: task.id,
			prompt: task.prompt,
			taskTitle: task.title,
			startInPlanMode: task.startInPlanMode,
			baseRef: task.baseRef,
			agentId: task.agentId,
			clineSettings: task.clineSettings,
		});
		if (!started.ok || !started.summary) {
			throw new Error(started.error ?? "Could not start task session.");
		}
	}

	const movement = await updateRuntimeWorkspaceState(runtimeClient, workspaceRepoPath, (latestState) => {
		const next = moveTaskToColumn(latestState.board, input.taskId, "in_progress");
		if (!next.task) {
			throw new Error(`Task "${input.taskId}" could not be resolved.`);
		}
		return next.moved ? { board: next.board, value: next } : { board: latestState.board, value: next };
	});

	return {
		ok: true,
		workspacePath: workspaceRepoPath,
		moved: movement.moved,
		sessionStarted,
		task: {
			id: task.id,
			prompt: task.prompt,
			column: "in_progress",
			workspacePath: workspaceRepoPath,
		},
	};
}
