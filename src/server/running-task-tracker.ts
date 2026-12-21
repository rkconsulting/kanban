// Live "an agent is working here" counts, per project, for the sidebar.
//
// The browser only receives session summaries for the workspace it is streaming, so a project
// row cannot count its own running turns client-side. The runtime-state hub sees every tracked
// terminal manager and native Cline service, so it keeps the count here and stamps it onto the
// `projects_updated` payload (which is global, unlike the session stream).
//
// The count is kept as a set of task ids rather than a number: `note` is called for every
// summary event of both owners, and add/delete is idempotent, so a replayed `running` summary
// cannot double-count and a settled turn cannot leave a spinner behind. It is deliberately
// O(live running tasks), not O(cards): the hub rebuilds the projects payload on every batched
// summary flush, and a board with hundreds of Done cards must not be walked there.
import type { RuntimeProjectSummary, RuntimeTaskSessionSummary } from "../core/api-contract";
import { isRunningTaskSession } from "../core/running-task-session";

export interface RunningTaskTracker {
	/** Record one summary from either owner; safe to call repeatedly with the same summary. */
	note: (workspaceId: string, summary: RuntimeTaskSessionSummary) => void;
	/** How many task turns are in flight for this project. */
	count: (workspaceId: string) => number;
	/** Drop a disposed project so a later re-add starts from zero. */
	forget: (workspaceId: string) => void;
	clear: () => void;
}

export function createRunningTaskTracker(): RunningTaskTracker {
	const runningTaskIdsByWorkspaceId = new Map<string, Set<string>>();
	return {
		note: (workspaceId, summary) => {
			const runningTaskIds = runningTaskIdsByWorkspaceId.get(workspaceId) ?? new Set<string>();
			if (isRunningTaskSession(summary.taskId, summary)) {
				runningTaskIds.add(summary.taskId);
			} else {
				runningTaskIds.delete(summary.taskId);
			}
			runningTaskIdsByWorkspaceId.set(workspaceId, runningTaskIds);
		},
		count: (workspaceId) => runningTaskIdsByWorkspaceId.get(workspaceId)?.size ?? 0,
		forget: (workspaceId) => {
			runningTaskIdsByWorkspaceId.delete(workspaceId);
		},
		clear: () => {
			runningTaskIdsByWorkspaceId.clear();
		},
	};
}

/**
 * Stable signature of what a `projects_updated` frame would change.
 *
 * It includes `runningTaskCount` on purpose: a turn ending (`running` -> `idle`) leaves every
 * column count untouched, so without it the hub's dedupe would swallow the frame and the
 * sidebar spinner would stay lit after the work stopped.
 */
export function buildProjectActivitySignature(projects: RuntimeProjectSummary[]): string {
	return projects
		.map(
			(project) =>
				`${project.id}:${project.taskCounts.backlog}:${project.taskCounts.in_progress}:${project.taskCounts.review}:${project.taskCounts.trash}:${project.runningTaskCount}`,
		)
		.join("|");
}

/**
 * Stamp each project with its live running count.
 *
 * `buildProjectsPayload` reads the board from disk, so it can only ever supply the placeholder
 * `runningTaskCount: 0`; this is the one place the in-memory count is applied, used by both the
 * broadcast and the first snapshot a client receives.
 */
export function withRunningTaskCounts(
	projects: RuntimeProjectSummary[],
	countForWorkspace: (workspaceId: string) => number,
): RuntimeProjectSummary[] {
	return projects.map((project) => ({
		...project,
		runningTaskCount: countForWorkspace(project.id),
	}));
}
