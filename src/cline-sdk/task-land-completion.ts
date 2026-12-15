// What a successful `task_land` means for the turn that made it.
//
// The tool declares `lifecycle.completesRun`, so the SDK ends the agent run as soon as a
// *successful* landing returns: the sections the agent passed as tool arguments are the report
// the user reads, and another model turn would only restate them at the user's expense.
//
// A failed landing is the opposite case. The agent is the only one who can resolve a paused
// rebase or retry a rejected push, so it must get the turn back — with the structure it needs to
// recover (stage, conflicting files, output tail). `completesRun` is a property of the *tool*,
// so the SDK cannot see that this particular call failed; it only knows `isError` on the result.
// Flipping that flag is what this module exists for, and it is deliberately the only place that
// decides a land's outcome from the tool's own payload.
import type { AgentHooks, AgentToolResult } from "@clinebot/shared";

import { TASK_LAND_TOOL_NAME } from "./task-land-tool";

export interface TaskLandCompletion {
	/** `landed`, or `nothing-to-do` when the branch was already up to date. */
	outcome: string;
	/** The land's own human-facing line ("Committed and pushed <commit> to <branch>."). */
	message: string | null;
}

const COMPLETED_OUTCOMES = new Set(["landed", "nothing-to-do"]);

function readPayload(text: string): Record<string, unknown> | null {
	const trimmed = text.trim();
	if (!trimmed.startsWith("{")) {
		return null;
	}
	try {
		const parsed: unknown = JSON.parse(trimmed);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed)
			? (parsed as Record<string, unknown>)
			: null;
	} catch {
		return null;
	}
}

/** The land result that ended the turn, when the run's output text is one. */
export function readTaskLandCompletion(finalText: string | null | undefined): TaskLandCompletion | null {
	if (!finalText) {
		return null;
	}
	const payload = readPayload(finalText);
	// The tool's own payload: `ok`, an outcome, and the agent's sections under `report`. Only a
	// completed landing ends a run, so anything else here is not this case.
	if (!payload || payload.ok !== true || !payload.report) {
		return null;
	}
	const outcome = typeof payload.outcome === "string" ? payload.outcome : null;
	if (!outcome || !COMPLETED_OUTCOMES.has(outcome)) {
		return null;
	}
	const message = typeof payload.message === "string" ? payload.message.trim() : "";
	return { outcome, message: message.length > 0 ? message : null };
}

/** Whether a `task_land` result reports work that still needs the agent. */
export function isUnfinishedTaskLandOutput(output: unknown): boolean {
	if (!output || typeof output !== "object" || Array.isArray(output)) {
		return false;
	}
	return (output as Record<string, unknown>).ok !== true;
}

/**
 * The turn's result says whether the land finished the job: a success ends the run (`completesRun`)
 * and a failure is marked as an error result so the agent loop keeps going.
 */
export function createTaskLandHooks(): AgentHooks {
	return {
		afterTool: ({ tool, result }) => {
			if (tool.name !== TASK_LAND_TOOL_NAME || result.isError === true) {
				return undefined;
			}
			if (!isUnfinishedTaskLandOutput(result.output)) {
				return undefined;
			}
			const marked: AgentToolResult = { ...result, isError: true };
			return { result: marked };
		},
	};
}
