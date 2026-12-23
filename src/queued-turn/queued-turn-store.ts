// In-memory queued turns, one per task, owned by the runtime rather than by a composer.
//
// Deliberately **not** persisted: a queued message exists to fire at the end of the turn it was
// armed during. If that turn never ends (a crash, a restart) the arm is gone, because a stale
// auto-send days later is the one outcome this feature must never produce. `sessions.json` keeps
// only the `queuedTurnAt` marker, which is what the composer renders.
import type { QueuedTurn } from "./queued-turn";

const queuedTurnByTaskId = new Map<string, QueuedTurn>();

/** Arms, or refreshes the message of an already-armed task (the user keeps editing). */
export function armQueuedTurn(taskId: string, turn: QueuedTurn): void {
	queuedTurnByTaskId.set(taskId, turn);
}

export function readQueuedTurn(taskId: string): QueuedTurn | null {
	return queuedTurnByTaskId.get(taskId) ?? null;
}

export function clearQueuedTurn(taskId: string): boolean {
	return queuedTurnByTaskId.delete(taskId);
}

/** Reads and removes in one step: a dispatch consumes the arm whether or not the send lands. */
export function takeQueuedTurn(taskId: string): QueuedTurn | null {
	const turn = queuedTurnByTaskId.get(taskId) ?? null;
	queuedTurnByTaskId.delete(taskId);
	return turn;
}

/** Test seam: the module map otherwise outlives a test file. */
export function resetQueuedTurnStore(): void {
	queuedTurnByTaskId.clear();
}
