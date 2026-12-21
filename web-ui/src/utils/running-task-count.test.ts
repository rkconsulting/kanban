import { describe, expect, it } from "vitest";

import type { RuntimeProjectSummary } from "@/runtime/types";
import { countRunningTasksAcrossProjects } from "@/utils/running-task-count";

function project(id: string, runningTaskCount: number | undefined): RuntimeProjectSummary {
	return {
		id,
		name: id,
		path: `/projects/${id}`,
		taskCounts: { backlog: 0, in_progress: 0, review: 0, trash: 0 },
		// The cast keeps the "runtime from before the field" case testable.
		runningTaskCount: runningTaskCount as number,
	};
}

describe("countRunningTasksAcrossProjects", () => {
	it("sums every project, not just the selected board", () => {
		expect(countRunningTasksAcrossProjects([project("a", 2), project("b", 1), project("c", 0)])).toBe(3);
	});

	it("is zero when no project has an agent turn in flight", () => {
		expect(countRunningTasksAcrossProjects([project("a", 0), project("b", 0)])).toBe(0);
	});

	it("treats a missing count as zero instead of NaN", () => {
		// A web-only rebuild can talk to a runtime that predates `runningTaskCount`.
		expect(countRunningTasksAcrossProjects([project("a", undefined), project("b", 2)])).toBe(2);
	});

	it("counts nothing for an empty project list", () => {
		expect(countRunningTasksAcrossProjects([])).toBe(0);
	});
});
