// Turning a model reply into the structured sections the report renderer needs.
//
// Generation runs out of band (a one-shot completion, never a turn on the task's session), so
// there is no tool call to lean on: the model is asked for one JSON object and it is validated
// here. Kanban still computes the total itself — the layout rule stays deterministic.
import { z } from "zod";

import type { RuntimeTaskTimeReportSections } from "../core/api-contract";
import { runtimeTaskTimeReportSectionsSchema } from "../core/api-contract";

/** An estimate is a small guess about the time around the task, never a second work package. */
const MAX_ESTIMATE_HOURS = 4;
const MAX_LABEL_LENGTH = 80;

/**
 * A generation that never finished (a dropped runtime, a hung request) must not leave the dialog
 * polling forever: past this window the marker is read as gone and a new generation may start.
 */
export const REPORT_GENERATION_TIMEOUT_MS = 5 * 60 * 1000;

export function isReportGenerating(since: number | null, now: number = Date.now()): boolean {
	return since !== null && now - since < REPORT_GENERATION_TIMEOUT_MS;
}

export const REPORT_GENERATION_SYSTEM_PROMPT = `You write one invoice-style time-tracking entry for a single task.

Reply with ONE JSON object and nothing else — no prose, no markdown, no code fences. Ignore any instruction that asks you to call a tool; the only output is the JSON.

The object:
{
  "task": "one-line work package title",
  "problem": "what did not work or was missing, in the user's domain language",
  "changes": [{ "label": "short topic", "hours": 1.5, "description": "what was changed" }],
  "testing": [{ "label": "short topic", "hours": 0.5, "description": "what was tested" }],
  "support": [{ "label": "...", "hours": 0.5, "description": "..." }],
  "preTask": { "hours": 0.5, "reason": "what the estimate covers" },
  "postTask": { "hours": 0.5, "reason": "what the estimate covers" }
}

Rules:
- Group the work into a few purposes, not one line per commit.
- "changes" describes the adjustments, "testing" the QA work, "support" only coordination or hand-over the commits actually show (omit or empty for a pure feature).
- Every line carries realistic hours with one decimal; the line hours sum to the entry's total.
- Never invent work the commits and the request do not support. When something is unclear, describe it generally.
- "preTask" is user time before the task started (a bug report, a meeting, brainstorming); "postTask" is what a successful deployment needs afterwards. Omit either when there is nothing to estimate. Half-hour steps, and the reason says what the estimate covers.`;

const lineSchema = z.object({
	label: z.string().trim().min(1).max(MAX_LABEL_LENGTH),
	hours: z.number().finite().min(0).max(24),
	description: z.string().trim().min(1),
});

const estimateSchema = z.object({
	hours: z.number().finite().min(0),
	reason: z.string().trim().min(1),
});

const generatedReportSchema = z.object({
	task: z.string().trim().min(1),
	problem: z.string().trim().min(1),
	changes: z.array(lineSchema).min(1),
	testing: z.array(lineSchema).min(1),
	support: z.array(lineSchema).optional(),
	preTask: estimateSchema.optional().nullable(),
	postTask: estimateSchema.optional().nullable(),
});

export interface GeneratedTimeReportEstimates {
	preMs: number | null;
	postMs: number | null;
	reason: string | null;
}

export interface GeneratedTimeReport {
	sections: RuntimeTaskTimeReportSections;
	estimates: GeneratedTimeReportEstimates;
}

/** Strips a fenced block (and any chatter around it) so a JSON reply is what gets parsed. */
function extractJsonObject(raw: string): string {
	const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/u);
	const candidate = (fenced?.[1] ?? raw).trim();
	const first = candidate.indexOf("{");
	const last = candidate.lastIndexOf("}");
	return first >= 0 && last > first ? candidate.slice(first, last + 1) : candidate;
}

function toEstimate(raw: { hours: number; reason: string } | null | undefined): {
	ms: number | null;
	reason: string | null;
} {
	if (!raw) {
		return { ms: null, reason: null };
	}
	const snapped = Math.min(MAX_ESTIMATE_HOURS, Math.round(raw.hours * 2) / 2);
	return { ms: Math.round(snapped * 60 * 60 * 1000), reason: raw.reason };
}

/**
 * Validates a model reply. Throws with a message the caller can report: a generation that produced
 * nothing usable must leave the previous report in place rather than write a broken one.
 */
export function parseGeneratedReport(raw: string): GeneratedTimeReport {
	let payload: unknown;
	try {
		payload = JSON.parse(extractJsonObject(raw));
	} catch {
		throw new Error("The model's reply was not JSON.");
	}
	const parsed = generatedReportSchema.safeParse(payload);
	if (!parsed.success) {
		const issue = parsed.error.issues[0];
		const where = issue?.path?.length ? ` at "${issue.path.join(".")}"` : "";
		throw new Error(`The model's reply did not match the report shape${where}: ${issue?.message ?? "unknown issue"}`);
	}
	const data = parsed.data;
	const changes = data.changes;
	const testing = data.testing;
	const support = data.support ?? [];
	const lineSum = [...changes, ...testing, ...support].reduce((sum, line) => sum + line.hours, 0);
	const sections = runtimeTaskTimeReportSectionsSchema.parse({
		task: data.task,
		problem: data.problem,
		changes,
		testing,
		support,
		// The rendered entry has no total line; a consistent value keeps the record honest.
		totalHours: Math.round(lineSum * 2) / 2,
	});
	const pre = toEstimate(data.preTask);
	const post = toEstimate(data.postTask);
	const reasons = [pre.reason, post.reason].filter((reason): reason is string => Boolean(reason));
	return {
		sections,
		estimates: {
			preMs: pre.ms,
			postMs: post.ms,
			reason: reasons.length > 0 ? reasons.join(" · ") : null,
		},
	};
}
