// The latest session summary of every task, for every project this runtime tracks.
//
// One socket carries every workspace's session frames, so the hub needs a copy of the live state
// that is not scoped to a single workspace: a browser that connects while project B has a stopped
// turn must learn about it without asking project B for anything. `note` is fed from the one
// funnel every summary of both owners passes through, and `list` is read once per connection.
//
// It is deliberately O(tasks with a session), never O(cards): the map only holds tasks that have
// actually reported a summary, and reading it does not touch the board.
import type { RuntimeTaskSessionSummary } from "../core/api-contract";

export interface LiveSessionSummaries {
	/** Record one summary; the newest `updatedAt` wins so a replayed frame cannot go backwards. */
	note: (workspaceId: string, summary: RuntimeTaskSessionSummary) => void;
	/** Every known summary of one project, in insertion order. */
	list: (workspaceId: string) => RuntimeTaskSessionSummary[];
	/** Projects that have at least one summary to send; a project with none is skipped. */
	workspaceIds: () => string[];
	/** Drop a disposed project so a later re-add starts empty. */
	forget: (workspaceId: string) => void;
	clear: () => void;
}

export function createLiveSessionSummaries(): LiveSessionSummaries {
	const summariesByWorkspaceId = new Map<string, Map<string, RuntimeTaskSessionSummary>>();
	return {
		note: (workspaceId, summary) => {
			const summaries = summariesByWorkspaceId.get(workspaceId) ?? new Map<string, RuntimeTaskSessionSummary>();
			const existing = summaries.get(summary.taskId);
			if (existing && existing.updatedAt > summary.updatedAt) {
				return;
			}
			summaries.set(summary.taskId, summary);
			summariesByWorkspaceId.set(workspaceId, summaries);
		},
		list: (workspaceId) => Array.from(summariesByWorkspaceId.get(workspaceId)?.values() ?? []),
		workspaceIds: () => Array.from(summariesByWorkspaceId.keys()),
		forget: (workspaceId) => {
			summariesByWorkspaceId.delete(workspaceId);
		},
		clear: () => {
			summariesByWorkspaceId.clear();
		},
	};
}
