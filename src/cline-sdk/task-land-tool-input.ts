// `task_land`'s arguments, and the one place that decides whether they are usable.
//
// The human-facing sections are written before the landing is attempted, so a rejected input is a
// *correctable mistake*, not a failed landing: the tool answers it with a structured payload the
// model can fix, and the transcript never renders it. Keeping the rule here is what lets the tool,
// the event adapter and history hydration agree on exactly which calls are internal round-trips.
import { parseTaskLandReport, TASK_LAND_REPORT_LIMITS, type TaskLandReport } from "../workspace/task-land-report";

export const TASK_LAND_TOOL_NAME = "task_land";

/** The outcome a `task_land` call reports when its arguments were unusable. */
export const TASK_LAND_INVALID_INPUT_OUTCOME = "invalid_input";

export const TASK_LAND_TOOL_INPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		headline: {
			type: "string",
			description: `One line for the widget title (about ${TASK_LAND_REPORT_LIMITS.headline} characters; a little over is fine).`,
		},
		subtitle: {
			type: "string",
			description: `One or two lines explaining the landing (about ${TASK_LAND_REPORT_LIMITS.subtitle} characters; a little over is fine).`,
		},
		whatChanged: {
			type: "string",
			description: `What you changed and why (up to ${TASK_LAND_REPORT_LIMITS.section} characters).`,
		},
		nextSteps: {
			type: "string",
			description: `What the operator might do next if this lands; "none" is allowed (up to ${TASK_LAND_REPORT_LIMITS.section} characters).`,
		},
		acceptance: {
			type: "string",
			description: `How a reviewer can tell the work is done (up to ${TASK_LAND_REPORT_LIMITS.section} characters).`,
		},
		message: { type: "string", description: "Commit subject (and optional body) for work the land has to commit." },
		branch: { type: "string", description: "Land on this new branch instead of the base ref." },
	},
	required: ["headline", "subtitle", "whatChanged", "nextSteps", "acceptance", "message"],
	additionalProperties: false,
};

const MAX_MESSAGE_LENGTH = 2000;

export interface TaskLandToolInput extends TaskLandReport {
	message: string;
	branch?: string;
}

export function parseTaskLandToolInput(raw: unknown): TaskLandToolInput {
	const report = parseTaskLandReport(raw);
	const record = raw as Record<string, unknown>;
	const message = typeof record.message === "string" ? record.message.trim() : "";
	if (!message) {
		throw new Error('task_land requires a non-empty "message" (the commit subject).');
	}
	const branch = typeof record.branch === "string" ? record.branch.trim() : "";
	return {
		...report,
		message: message.slice(0, MAX_MESSAGE_LENGTH),
		...(branch ? { branch } : {}),
	};
}

export type TaskLandToolInputResult = { kind: "ok"; input: TaskLandToolInput } | { kind: "rejected"; message: string };

/**
 * Parse the arguments once, keeping *why* they were unusable.
 *
 * The tool needs the parsed input or the reason; the event adapter only needs to know whether this
 * call is a correctable round-trip that must not reach the transcript. Both read this one answer.
 */
export function resolveTaskLandToolInput(raw: unknown): TaskLandToolInputResult {
	try {
		return { kind: "ok", input: parseTaskLandToolInput(raw) };
	} catch (error) {
		const message = error instanceof Error ? error.message.trim() : String(error).trim();
		return { kind: "rejected", message: message || "task_land arguments are unusable." };
	}
}

/** The rejection message for unusable arguments, or `null` when the call can proceed. */
export function readTaskLandInputRejection(raw: unknown): string | null {
	const result = resolveTaskLandToolInput(raw);
	return result.kind === "rejected" ? result.message : null;
}

// The SDK's mistake tracker reports a turn whose tool calls all failed as recoverable error text:
// `<n> tool call(s) failed: [task_land] {<result payload>}`. Matching both halves keeps a provider
// error that merely mentions the tool name from being mistaken for one.
const TOOL_FAILURE_NOTICE_PATTERN = /tool call\(s\) failed/i;
const TASK_LAND_FAILURE_DETAIL_PATTERN = /\[\s*task_land\s*\]/;

/**
 * Whether a recoverable agent error is the SDK reporting a failed `task_land` call.
 *
 * Such an error is not information for the user: a rejected input is corrected by the model, and
 * a failed landing is already rendered by its widget. The transcript writes nothing for it.
 */
export function isTaskLandToolFailureNotice(message: string | null | undefined): boolean {
	const text = message?.trim();
	if (!text) {
		return false;
	}
	return TOOL_FAILURE_NOTICE_PATTERN.test(text) && TASK_LAND_FAILURE_DETAIL_PATTERN.test(text);
}
