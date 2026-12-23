// What "Done" means for a task Kanban finished on its own.
//
// Same shape as a user's trash move, minus the UI: the card leaves its column, the session stops,
// and the worktree is dropped. The clean-up is best effort on purpose — the board move is the
// outcome the user sees, and a stranded session or worktree must not undo it. Dropping a worktree
// is lossless (`deleteTaskWorktree` records the HEAD plus a dirty patch), so restoring the card
// rebuilds it.
import { trashTaskAndGetReadyLinkedTaskIds } from "../core/task-board-mutations";
import { mutateWorkspaceState } from "../state/workspace-state";

export interface TaskDoneTransitionDeps {
	/** Stops whichever session owner holds the task. */
	stopSession: (taskId: string) => Promise<void>;
	deleteWorktree: (input: { repoPath: string; taskId: string }) => Promise<unknown>;
	/** Best effort: a failure here is reported by the caller, not thrown at it. */
	onCleanupError?: (message: string) => void;
}

export interface TaskDoneTransitionInput {
	workspacePath: string;
	taskId: string;
	deps: TaskDoneTransitionDeps;
}

/**
 * Moves the card to Done and cleans up after it. Resolves false when the card was not on the
 * board (nothing moved, so nothing is cleaned up).
 */
export async function moveTaskToDone(input: TaskDoneTransitionInput): Promise<boolean> {
	const mutation = await mutateWorkspaceState(input.workspacePath, (state) => {
		const trashed = trashTaskAndGetReadyLinkedTaskIds(state.board, input.taskId);
		return trashed.moved
			? { board: trashed.board, value: trashed }
			: { board: state.board, value: trashed, save: false };
	});
	if (!mutation.value.moved) {
		return false;
	}
	const reportError = (error: unknown): void => {
		input.deps.onCleanupError?.(error instanceof Error ? error.message : String(error));
	};
	try {
		await input.deps.stopSession(input.taskId);
	} catch (error) {
		reportError(error);
	}
	try {
		await input.deps.deleteWorktree({ repoPath: input.workspacePath, taskId: input.taskId });
	} catch (error) {
		reportError(error);
	}
	return true;
}
