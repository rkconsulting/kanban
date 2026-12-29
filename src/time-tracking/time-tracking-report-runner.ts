// Generating one task's time report, out of band.
//
// A report used to be produced by a real turn on the task's session (`time_tracking_report` plus a
// chat message), which leaked the prompt and the tool call into the transcript and could wake a
// Done task. It is now a single one-shot completion: no session, no transcript, no card move. The
// call is booked in the usage ledger as `kind: "auxiliary"` (with its provider, model, tokens,
// cost and measured generation window), so it counts toward the overall cost and speed stats while
// staying distinguishable from the agent's own spend.
import { runSdkOneShotCompletionWithUsage } from "../cline-sdk/sdk-provider-boundary";
import type { RuntimeTaskTimeReport, RuntimeTimeTrackingLanguage } from "../core/api-contract";
import type { UsageSample } from "../usage/usage-buckets";
import { buildTimeTrackingReport } from "./time-tracking-report";
import { parseGeneratedReport, REPORT_GENERATION_SYSTEM_PROMPT } from "./time-tracking-report-generation";
import { recordTaskTimeEstimate, saveTaskTimeReport, setTaskReportGenerating } from "./time-tracking-store";

export interface ReportGenerationModel {
	providerId: string;
	modelId: string;
	apiKey?: string | null;
	baseUrl?: string | null;
}

export interface RunTimeReportGenerationInput {
	/** Project repository path: the time record lives per project. */
	repoPath: string;
	taskId: string;
	/** The rendered prompt (tracked totals, commits, land next steps, manual positions). */
	prompt: string;
	language: RuntimeTimeTrackingLanguage;
	/** The tracked total the report is written against, for the "tracked vs reported" note. */
	trackedMs: number;
	model: ReportGenerationModel;
	/** Books the call in the usage ledger; absent when the runtime has no recorder. */
	recordUsage?: ((sample: UsageSample) => void) | undefined;
}

/**
 * Runs the generation and writes the report + the agent's pre-/post-task estimates.
 *
 * A failure leaves the previous report in place, records the reason on the task's record (the
 * dialog shows it) and rethrows so the caller can log it.
 */
export async function runTimeReportGeneration(input: RunTimeReportGenerationInput): Promise<RuntimeTaskTimeReport> {
	const startedAt = Date.now();
	try {
		const result = await runSdkOneShotCompletionWithUsage({
			providerId: input.model.providerId,
			modelId: input.model.modelId,
			apiKey: input.model.apiKey ?? null,
			baseUrl: input.model.baseUrl ?? null,
			systemPrompt: REPORT_GENERATION_SYSTEM_PROMPT,
			userPrompt: input.prompt,
		});
		// Booked before parsing: the model call happened whether or not its reply was usable.
		input.recordUsage?.({
			at: Date.now(),
			kind: "auxiliary",
			providerId: input.model.providerId,
			modelId: input.model.modelId,
			workspacePath: input.repoPath,
			taskId: input.taskId,
			inputTokens: result.usage.inputTokens,
			outputTokens: result.usage.outputTokens,
			cacheReadTokens: result.usage.cacheReadTokens,
			cacheWriteTokens: result.usage.cacheWriteTokens,
			costDeltaUsd: result.usage.costUsd,
			rateWindowMs: result.usage.windowMs,
			rateOutputTokens: result.usage.outputTokens,
		});
		const generated = parseGeneratedReport(result.text);
		const report = buildTimeTrackingReport({
			sections: generated.sections,
			language: input.language,
			source: "agent",
			trackedMs: input.trackedMs,
			now: startedAt,
		});
		await saveTaskTimeReport(input.repoPath, input.taskId, report);
		await recordTaskTimeEstimate(input.repoPath, input.taskId, generated.estimates);
		return report;
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await setTaskReportGenerating(input.repoPath, input.taskId, null, message).catch(() => undefined);
		throw error;
	}
}
