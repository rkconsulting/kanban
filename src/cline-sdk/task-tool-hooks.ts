// One `localRuntime.hooks` bundle for the Kanban-owned tools a task session can carry.
//
// Both tools declare `completesRun`, so a returned result ends the run — and a returned result is
// a success as far as the agent loop is concerned. A *failed* payload therefore has to be re-marked
// as an error, or the turn would end on a failure the agent could have fixed. Both tools share this
// one `afterTool` because `localRuntime.hooks` is a single object.
import type { AgentHooks, AgentToolResult } from "@clinebot/shared";

import { isUnfinishedTaskLandOutput } from "./task-land-completion";
import { TASK_LAND_TOOL_NAME } from "./task-land-tool";
import { isUnfinishedTimeTrackingReportOutput } from "./time-tracking-completion";
import { TIME_TRACKING_REPORT_TOOL_NAME } from "./time-tracking-tool";

function isUnfinishedToolOutput(toolName: string, output: unknown): boolean {
	if (toolName === TASK_LAND_TOOL_NAME) {
		return isUnfinishedTaskLandOutput(output);
	}
	if (toolName === TIME_TRACKING_REPORT_TOOL_NAME) {
		return isUnfinishedTimeTrackingReportOutput(output);
	}
	return false;
}

export function createTaskToolHooks(): AgentHooks {
	return {
		afterTool: ({ tool, result }) => {
			if (result.isError === true || !isUnfinishedToolOutput(tool.name, result.output)) {
				return undefined;
			}
			const marked: AgentToolResult = { ...result, isError: true };
			return { result: marked };
		},
	};
}
