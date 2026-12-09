// Project-level auto-continue diagnostics for Settings.
//
// Derived from the session summaries, never from a second log file: a decision is already stored
// on the task's summary, and those summaries persist in `sessions.json`, so the numbers survive a
// runtime restart and cover cards that are already in Done.

import type { RuntimeAutoContinueDiagnostics, RuntimeTaskSessionSummary } from "../core/api-contract";
import type { AutoContinueSettings } from "./auto-continue-settings";

export interface BuildAutoContinueDiagnosticsInput {
	/** Both session owners may know the same task; the newest decision wins. */
	summaries: readonly RuntimeTaskSessionSummary[];
	settings: AutoContinueSettings;
	judgeConfigured: boolean;
}

function decisionAt(summary: RuntimeTaskSessionSummary): number {
	return summary.lastAutoContinueDecision?.at ?? -1;
}

/** Dedupes by task id, keeping the summary that holds the newest recorded decision. */
function dedupeSummaries(summaries: readonly RuntimeTaskSessionSummary[]): RuntimeTaskSessionSummary[] {
	const byTaskId = new Map<string, RuntimeTaskSessionSummary>();
	for (const summary of summaries) {
		const existing = byTaskId.get(summary.taskId);
		if (!existing || decisionAt(summary) > decisionAt(existing)) {
			byTaskId.set(summary.taskId, summary);
		}
	}
	return [...byTaskId.values()];
}

function isJudgeFailure(summary: RuntimeTaskSessionSummary): boolean {
	const decision = summary.lastAutoContinueDecision;
	if (!decision || decision.source !== "judge") {
		return false;
	}
	return Boolean(decision.error) || decision.reason.startsWith("judge_failed");
}

export function buildAutoContinueDiagnostics(input: BuildAutoContinueDiagnosticsInput): RuntimeAutoContinueDiagnostics {
	const summaries = dedupeSummaries(input.summaries);
	let decisions = 0;
	let nudges = 0;
	let stops = 0;
	let judgeFailures = 0;
	let costUsd = 0;
	let lastError: RuntimeAutoContinueDiagnostics["lastError"] = null;

	for (const summary of summaries) {
		nudges += summary.autoContinueCount ?? 0;
		costUsd += summary.autoContinueCostUsd ?? 0;
		const decision = summary.lastAutoContinueDecision;
		if (!decision) {
			continue;
		}
		decisions += 1;
		if (decision.action === "stop") {
			stops += 1;
		}
		if (!isJudgeFailure(summary)) {
			continue;
		}
		judgeFailures += 1;
		if (!lastError || decision.at > lastError.at) {
			lastError = {
				taskId: summary.taskId,
				at: decision.at,
				message: decision.error ?? decision.reason,
			};
		}
	}

	return {
		effective: {
			enabled: input.settings.enabled,
			judgeConfirmationEnabled: input.settings.judgeConfirmationEnabled,
			judgeConfigured: input.judgeConfigured,
			provider: input.settings.provider,
			model: input.settings.model,
			finishedThreshold: input.settings.finishedThreshold,
			nudgeBudget: input.settings.nudgeBudget,
		},
		totals: {
			tasks: summaries.length,
			decisions,
			nudges,
			stops,
			judgeFailures,
			costUsd,
		},
		lastError,
	};
}
