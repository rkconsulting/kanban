// The board side of a runtime auto-continue nudge: which card a finished turn belongs to.
//
// A nudge needs the card's title and prompt (the judge reads both) and its column (a card in
// Backlog or Done is not live work). The browser used to read this from the board it already had;
// the runtime reads the same board through the cached state reader, once per judged turn — never per
// summary, which is what keeps the broadcast path O(1) in card count.

import type { RuntimeBoardCard, RuntimeBoardColumnId } from "../core/api-contract";
import { loadWorkspaceBoardById } from "../state/workspace-state";

/**
 * Columns a settled turn may be nudged from. `review` is included deliberately: a native Cline turn
 * ends in `awaiting_review`, and the board moves such a card to review on exactly that state, so a
 * nudge gated on `in_progress` alone could only ever reach a task's first finished turn.
 */
const AUTO_CONTINUE_COLUMNS: readonly RuntimeBoardColumnId[] = ["in_progress", "review"];

export interface AutoContinueTask {
	card: RuntimeBoardCard;
	column: RuntimeBoardColumnId;
}

export function isAutoContinueColumn(column: RuntimeBoardColumnId): boolean {
	return AUTO_CONTINUE_COLUMNS.includes(column);
}

/** The card and column of a task, or null when the board does not know it (a home chat session). */
export async function loadAutoContinueTask(workspaceId: string, taskId: string): Promise<AutoContinueTask | null> {
	const board = await loadWorkspaceBoardById(workspaceId);
	for (const column of board.columns) {
		const card = column.cards.find((candidate) => candidate.id === taskId);
		if (card) {
			return { card, column: column.id };
		}
	}
	return null;
}
