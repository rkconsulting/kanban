// The header readout's number.
//
// It is the app-wide total, not the selected board's: an agent working in another project is
// still work happening while the user looks at this one, and the per-project spinner in the
// sidebar would otherwise contradict the header ("0 tasks running" next to a spinning project).
// Each project's count is produced by the runtime from live session summaries
// (`isRunningTaskSession`), so nothing here re-derives it from the current workspace's sessions.
import type { RuntimeProjectSummary } from "@/runtime/types";

/**
 * `?? 0` covers a web-only rebuild talking to a runtime that predates the field; without it the
 * total would read `NaN` in the header.
 */
export function countRunningTasksAcrossProjects(projects: RuntimeProjectSummary[]): number {
	let total = 0;
	for (const project of projects) {
		total += project.runningTaskCount ?? 0;
	}
	return total;
}
