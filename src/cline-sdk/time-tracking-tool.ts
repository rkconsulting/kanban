// The `time_tracking_report` tool: finalizing a task's time tracking as a Kanban-owned tool call.
//
// The finalization prompt is a real user turn on the task's own session, so the agent has the
// transcript and the commits in front of it. It answers with structured sections instead of prose:
// Kanban renders the invoice format (`time-tracking-report.ts`), writes the durable record, and
// marks the task finalized — none of which the agent may do itself.
import type { AgentTool } from "@clinebot/shared";

import {
	type RuntimeTaskTimeReportSections,
	type RuntimeTimeTrackingLanguage,
	runtimeTaskTimeReportSectionsSchema,
} from "../core/api-contract";

export const TIME_TRACKING_REPORT_TOOL_NAME = "time_tracking_report";

export const TIME_TRACKING_REPORT_TOOL_DESCRIPTION = `Finalize this task's time-tracking report.

Call this tool once with the report's content. Kanban renders the invoice-style layout, stores the report and marks the task finalized, so this call is the deliverable — do not write the report as prose.

Sections:
- task: one-line title of the work package.
- problem: what did not work or was missing, in the user's domain language.
- changes: the adjustments, each with a short label, hours (one decimal) and a description.
- testing: the testing / QA lines, same shape. At least one line.
- support: coordination, review or hand-over lines; empty for a pure feature.
- totalHours: the entry's total, rounded to a half hour.
- preTask: optional estimate of the user time before the task existed (a bug report, a meeting, brainstorming), as { hours, reason }.
- postTask: optional estimate of what a successful deployment needs afterwards, as { hours, reason }. Ground it in the land's next steps.

Every manually entered position from the prompt MUST appear with its given duration. Keep the sum of the line hours equal to totalHours, and never invent work the commits do not support.`;

const LINE_ARRAY_SCHEMA = {
	type: "array",
	items: {
		type: "object",
		properties: {
			label: { type: "string" },
			hours: { type: "number" },
			description: { type: "string" },
		},
		required: ["label", "hours", "description"],
		additionalProperties: false,
	},
};

const ESTIMATE_SCHEMA = {
	type: "object",
	properties: {
		hours: { type: "number" },
		reason: { type: "string" },
	},
	required: ["hours", "reason"],
	additionalProperties: false,
};

export const TIME_TRACKING_REPORT_TOOL_INPUT_SCHEMA: Record<string, unknown> = {
	type: "object",
	properties: {
		language: { type: "string", enum: ["en", "de"], description: "Report language, copied from the prompt." },
		task: { type: "string", description: "One-line title of the work package." },
		problem: { type: "string", description: "What did not work or was missing." },
		changes: { ...LINE_ARRAY_SCHEMA, minItems: 1 },
		testing: { ...LINE_ARRAY_SCHEMA, minItems: 1 },
		support: LINE_ARRAY_SCHEMA,
		totalHours: { type: "number", description: "Total hours for the entry, rounded to a half hour." },
		preTask: ESTIMATE_SCHEMA,
		postTask: ESTIMATE_SCHEMA,
	},
	required: ["language", "task", "problem", "changes", "testing", "totalHours"],
	additionalProperties: false,
};

const MAX_TOTAL_DEVIATION_HOURS = 0.51;
const MAX_LABEL_LENGTH = 80;
/** An estimate is a small guess about the time around the task, never a second work package. */
const MAX_ESTIMATE_HOURS = 4;

export interface TimeTrackingReportEstimates {
	preMs: number | null;
	postMs: number | null;
	reason: string | null;
}

export interface TimeTrackingReportToolInput {
	language: RuntimeTimeTrackingLanguage;
	sections: RuntimeTaskTimeReportSections;
	estimates: TimeTrackingReportEstimates;
}

function readEstimateHours(raw: unknown, field: string): { ms: number | null; reason: string | null } {
	if (raw === undefined || raw === null) {
		return { ms: null, reason: null };
	}
	const record = raw as Record<string, unknown>;
	const hours = typeof record.hours === "number" ? record.hours : Number.NaN;
	const reason = typeof record.reason === "string" ? record.reason.trim() : "";
	if (!Number.isFinite(hours) || hours < 0) {
		throw new Error(`time_tracking_report: "${field}" needs a non-negative "hours".`);
	}
	if (!reason) {
		throw new Error(`time_tracking_report: "${field}" needs a short "reason".`);
	}
	const snapped = Math.min(MAX_ESTIMATE_HOURS, Math.round(hours * 2) / 2);
	return { ms: Math.round(snapped * 60 * 60 * 1000), reason };
}

function readLines(raw: unknown, field: string): RuntimeTaskTimeReportSections["changes"] {
	if (!Array.isArray(raw)) {
		throw new Error(`time_tracking_report requires an array for "${field}".`);
	}
	return raw.map((entry, index) => {
		const record = entry as Record<string, unknown>;
		const label = typeof record.label === "string" ? record.label.trim().slice(0, MAX_LABEL_LENGTH) : "";
		const description = typeof record.description === "string" ? record.description.trim() : "";
		const hours = typeof record.hours === "number" ? record.hours : Number.NaN;
		if (!label) {
			throw new Error(`time_tracking_report: "${field}" line ${index + 1} needs a non-empty "label".`);
		}
		if (!description) {
			throw new Error(`time_tracking_report: "${field}" line ${index + 1} needs a non-empty "description".`);
		}
		if (!Number.isFinite(hours) || hours < 0 || hours > 24) {
			throw new Error(`time_tracking_report: "${field}" line ${index + 1} needs "hours" between 0 and 24.`);
		}
		return { label, description, hours };
	});
}

/** Validates the model's arguments and enforces the one rule the layout depends on. */
export function parseTimeTrackingReportToolInput(raw: unknown): TimeTrackingReportToolInput {
	const record = (raw ?? {}) as Record<string, unknown>;
	const language: RuntimeTimeTrackingLanguage = record.language === "de" ? "de" : "en";
	const task = typeof record.task === "string" ? record.task.trim() : "";
	const problem = typeof record.problem === "string" ? record.problem.trim() : "";
	if (!task) {
		throw new Error('time_tracking_report requires a non-empty "task" (the work package title).');
	}
	if (!problem) {
		throw new Error('time_tracking_report requires a non-empty "problem" (what did not work).');
	}
	const changes = readLines(record.changes, "changes");
	const testing = readLines(record.testing, "testing");
	if (changes.length === 0) {
		throw new Error('time_tracking_report needs at least one "changes" line.');
	}
	if (testing.length === 0) {
		throw new Error('time_tracking_report needs at least one "testing" line.');
	}
	const support = record.support === undefined ? [] : readLines(record.support, "support");
	const totalHours = typeof record.totalHours === "number" ? record.totalHours : Number.NaN;
	if (!Number.isFinite(totalHours) || totalHours <= 0) {
		throw new Error('time_tracking_report requires a positive "totalHours".');
	}
	const lineSum = [...changes, ...testing, ...support].reduce((sum, line) => sum + line.hours, 0);
	if (Math.abs(lineSum - totalHours) > MAX_TOTAL_DEVIATION_HOURS) {
		throw new Error(
			`time_tracking_report: totalHours (${totalHours}) must match the sum of the line hours (${lineSum.toFixed(1)}). Fix the hours and call again.`,
		);
	}
	const sections = runtimeTaskTimeReportSectionsSchema.parse({
		task,
		problem,
		changes,
		testing,
		support,
		// The rendered entry has no total line; a consistent value keeps the tool's answer honest.
		totalHours: Math.round(lineSum * 2) / 2,
	});
	const pre = readEstimateHours(record.preTask, "preTask");
	const post = readEstimateHours(record.postTask, "postTask");
	const reasons = [pre.reason, post.reason].filter((reason): reason is string => Boolean(reason));
	return {
		language,
		sections,
		estimates: {
			preMs: pre.ms,
			postMs: post.ms,
			reason: reasons.length > 0 ? reasons.join(" · ") : null,
		},
	};
}

export interface CreateTimeTrackingReportToolOptions {
	/** Writes the report and marks the task finalized. Throwing reports a failure to the agent. */
	onReport: (input: TimeTrackingReportToolInput) => Promise<void> | void;
}

export function createTimeTrackingReportTool(options: CreateTimeTrackingReportToolOptions): AgentTool {
	return {
		name: TIME_TRACKING_REPORT_TOOL_NAME,
		description: TIME_TRACKING_REPORT_TOOL_DESCRIPTION,
		inputSchema: TIME_TRACKING_REPORT_TOOL_INPUT_SCHEMA,
		// The report IS the deliverable, so a successful call ends the run. A failure is flipped to
		// an error result by the hook (`time-tracking-completion.ts`), which hands the turn back.
		lifecycle: { completesRun: true },
		execute: async (input: unknown) => {
			const parsed = parseTimeTrackingReportToolInput(input);
			await options.onReport(parsed);
			return {
				ok: true,
				kind: "time_tracking_report",
				language: parsed.language,
				lines: parsed.sections.changes.length + parsed.sections.testing.length + parsed.sections.support.length,
				totalHours: parsed.sections.totalHours,
			};
		},
	};
}
