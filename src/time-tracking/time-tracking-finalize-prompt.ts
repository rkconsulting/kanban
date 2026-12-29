// Building the prompt the finalizing turn reads.
//
// Kept out of the tRPC API so the prompt can be assembled (and tested) without a runtime scope:
// it needs the task, the tracked totals, the agent's own land report and the manual positions.
import type { RuntimeTaskTimeResponse, RuntimeTimeTrackingLanguage } from "../core/api-contract";
import { renderTimeTrackingPrompt } from "./time-tracking-prompt";

/** Hours and minutes, so the prompt carries a number a model can reason about. */
export function formatTrackedDuration(ms: number): string {
	const totalMinutes = Math.round(Math.max(0, ms) / 60_000);
	const hours = Math.floor(totalMinutes / 60);
	const minutes = totalMinutes % 60;
	if (hours === 0) {
		return `${minutes}m`;
	}
	return minutes === 0 ? `${hours}h` : `${hours}h ${minutes}m`;
}

export function describeManualPositions(entries: RuntimeTaskTimeResponse["manual"]): string {
	if (entries.length === 0) {
		return "(none)";
	}
	return entries
		.map((entry) => {
			const label = entry.label ? `${entry.kind}: ${entry.label}` : entry.kind;
			return `- ${label} — ${formatTrackedDuration(entry.ms)}`;
		})
		.join("\n");
}

/** A structural view of a transcript message, so this module needs no SDK import. */
export interface FinalizeTranscriptMessage {
	role: string;
	content: string;
	meta?: { toolName?: string | null } | null;
}

function readJsonString(text: string, field: string): string | null {
	try {
		const parsed: unknown = JSON.parse(text);
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return null;
		}
		const value = (parsed as Record<string, unknown>)[field];
		return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
	} catch {
		return null;
	}
}

/**
 * The land's own "what you might do next" section: the post-task estimate is grounded there, and
 * the transcript is where it survives (the summary keeps only the outcome, not the sections).
 */
export function readLastLandNextSteps(messages: readonly FinalizeTranscriptMessage[]): string | null {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const message = messages[index];
		if (!message || message.meta?.toolName !== "task_land") {
			continue;
		}
		const nextSteps = readJsonString(message.content, "nextSteps");
		if (nextSteps && nextSteps.toLowerCase() !== "none") {
			return nextSteps;
		}
	}
	return null;
}

export interface TimeTrackingFinalizePromptInput {
	template: string;
	language: RuntimeTimeTrackingLanguage;
	style: string;
	format: string;
	taskTitle: string;
	taskPrompt: string;
	commits: string;
	files: string;
	totals: RuntimeTaskTimeResponse;
	betweenTurnMean: string;
	landNextSteps: string | null;
}

export function createTimeTrackingFinalizePrompt(input: TimeTrackingFinalizePromptInput): string {
	const totals = input.totals;
	const estimatedParts = [
		totals.inferredBetweenMs > 0
			? `inferred between turns: ${formatTrackedDuration(totals.inferredBetweenMs)} over ${totals.inferredBetweenGaps} gaps`
			: null,
		totals.estimatedPreMs !== null
			? `before the task (estimated): ${formatTrackedDuration(totals.estimatedPreMs)}`
			: null,
		totals.estimatedPostMs !== null
			? `after the task (estimated): ${formatTrackedDuration(totals.estimatedPostMs)}`
			: null,
	].filter((part): part is string => part !== null);
	const timeTracking = [
		`agent: ${formatTrackedDuration(totals.agentTimeMs)}`,
		`focused on the task (transcript viewer open): ${formatTrackedDuration(totals.timeFocussedMs)}`,
		`manual positions: ${formatTrackedDuration(totals.manualMs)}`,
		`total measured: ${formatTrackedDuration(totals.totalMs)}`,
		...(estimatedParts.length > 0 ? [`estimates: ${estimatedParts.join("; ")}`] : []),
	].join("\n");
	return renderTimeTrackingPrompt({
		template: input.template,
		language: input.language,
		vars: {
			language: input.language === "de" ? "Deutsch" : "English",
			style: input.style,
			format: input.format,
			taskTitle: input.taskTitle,
			taskPrompt: input.taskPrompt,
			commits: input.commits,
			files: input.files,
			timeTracking,
			manualPositions: describeManualPositions(totals.manual),
			readingEstimate: input.betweenTurnMean,
			landNextSteps: input.landNextSteps ?? "(no land report on this task yet)",
		},
	});
}
