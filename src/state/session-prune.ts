// Removing session summaries that can no longer be rendered by anything.
//
// `sessions.json` accumulates one entry per task that ever ran, and nothing ever removed one: a
// card deleted from the board, or a task id of a project that was re-created, leaves an entry that
// no surface can reach. On the dev machine that was 644 of 1195 entries (≈3 MB) in one project.
//
// Two rules keep this from ever costing the user something:
//
//  1. **Only settled entries** — `interrupted` / `awaiting_review`. A `running` task, or one whose
//     guard question is waiting for an answer, is never a candidate.
//  2. **Only entries the board no longer has.** A card that still exists keeps its summary even
//     when it sits in Done: that entry is what renders the card's cost, git chip and review. Its
//     bulk is removed by the projection (`session-summary-projection.ts`), not by deleting it.
//
// The retention window is the age of the entry's own last update (`updatedAt`), which is the only
// timestamp the board writes per task.

import type { RuntimeBoardData, RuntimeTaskSessionSummary } from "../core/api-contract";
import { isSettledSessionState } from "./session-summary-projection";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * How long an unreachable entry is kept before it is removed.
 *
 * A dead entry belongs to a card that no board has any more, so nothing can render it; the window
 * only covers the case where an older `board.json` is restored by hand and its cards expect their
 * summaries back. Two weeks is long enough for that, and keeps a settled board's record at one
 * compact entry per card instead of one per task that ever ran. `KANBAN_SESSION_PRUNE_RETENTION_DAYS`
 * overrides it.
 */
export const DEFAULT_SESSION_PRUNE_RETENTION_MS = 14 * DAY_MS;

/** `KANBAN_SESSION_PRUNE_RETENTION_DAYS` overrides the window; a value that is not a positive number is ignored. */
export function resolveSessionPruneRetentionMs(): number {
	const raw = process.env.KANBAN_SESSION_PRUNE_RETENTION_DAYS?.trim();
	if (!raw) {
		return DEFAULT_SESSION_PRUNE_RETENTION_MS;
	}
	const days = Number(raw);
	if (!Number.isFinite(days) || days <= 0) {
		return DEFAULT_SESSION_PRUNE_RETENTION_MS;
	}
	return Math.round(days * DAY_MS);
}

export interface SessionPruneOptions {
	/** Age past which a dead entry is removed. Defaults to `DEFAULT_SESSION_PRUNE_RETENTION_MS`. */
	retentionMs?: number;
	now?: number;
}

export interface SessionPruneResult {
	sessions: Record<string, RuntimeTaskSessionSummary>;
	prunedTaskIds: string[];
}

export function collectBoardTaskIds(board: RuntimeBoardData): Set<string> {
	const taskIds = new Set<string>();
	for (const column of board.columns) {
		for (const card of column.cards) {
			taskIds.add(card.id);
		}
	}
	return taskIds;
}

/** A settled entry whose card is gone and whose last update is older than the retention window. */
export function isPrunableSessionSummary(
	summary: RuntimeTaskSessionSummary,
	boardTaskIds: ReadonlySet<string>,
	options: SessionPruneOptions = {},
): boolean {
	if (boardTaskIds.has(summary.taskId)) {
		return false;
	}
	if (!isSettledSessionState(summary.state)) {
		return false;
	}
	if (summary.pendingGuard) {
		return false;
	}
	const retentionMs = options.retentionMs ?? DEFAULT_SESSION_PRUNE_RETENTION_MS;
	const now = options.now ?? Date.now();
	return now - summary.updatedAt > retentionMs;
}

export function pruneDeadSessionSummaries(
	sessions: Record<string, RuntimeTaskSessionSummary>,
	board: RuntimeBoardData,
	options: SessionPruneOptions = {},
): SessionPruneResult {
	const boardTaskIds = collectBoardTaskIds(board);
	const prunedTaskIds: string[] = [];
	let pruned: Record<string, RuntimeTaskSessionSummary> | null = null;
	for (const [taskId, summary] of Object.entries(sessions)) {
		if (!isPrunableSessionSummary(summary, boardTaskIds, options)) {
			continue;
		}
		pruned ??= { ...sessions };
		delete pruned[taskId];
		prunedTaskIds.push(taskId);
	}
	return {
		sessions: pruned ?? sessions,
		prunedTaskIds,
	};
}
