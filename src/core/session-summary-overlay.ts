// Overlays the terminal manager's summaries onto a persisted set without letting a startup copy win.
//
// `sessions.json` is written from the browser, and the terminal manager hydrates *every* task's
// summary from it at startup — including the Cline tasks it does not own. Overwriting a payload with
// those entries wrote the startup copy back to disk on every save, reverting anything a Cline
// session had reported since (cost, agent time, state). A summary therefore only wins when the
// manager is actually running that task, or when it is newer than the copy it would replace.
import type { RuntimeTaskSessionSummary } from "./api-contract";

/** The manager side this needs: what it holds, and which of its entries is running. */
export interface LiveSessionSummarySource {
	listSummaries(): RuntimeTaskSessionSummary[];
	isTaskSessionLive(taskId: string): boolean;
}

/**
 * Overlays `source`'s summaries onto `target`, in place.
 *
 * Returns `true` when anything changed, so a caller that persists or broadcasts can skip unchanged
 * work.
 */
export function overlayLiveSessionSummaries(
	target: Record<string, RuntimeTaskSessionSummary>,
	source: LiveSessionSummarySource,
): boolean {
	let changed = false;
	for (const summary of source.listSummaries()) {
		const existing = target[summary.taskId];
		if (existing) {
			// A session the manager is running is authoritative for its task; a hydrated entry only
			// describes a task it no longer runs, so it has to earn its place by being newer.
			const isAuthoritative = source.isTaskSessionLive(summary.taskId);
			if (!isAuthoritative && summary.updatedAt <= existing.updatedAt) {
				continue;
			}
		}
		target[summary.taskId] = summary;
		changed = true;
	}
	return changed;
}
