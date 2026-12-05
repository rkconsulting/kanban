// The runtime-side half of `evaluateAutoContinue`: build the judge, decide, record the decision.
//
// It lives here (not inline in `runtime-api.ts`) because three things have to stay together and
// stay testable: the API key never leaves the runtime, the decision is recorded on the session
// summary for **both** outcomes, and a failed evaluation is recorded too. A `stop` nobody can see
// is indistinguishable from a loop that never ran.

import type {
	RuntimeAutoContinueEvaluateRequest,
	RuntimeAutoContinueEvaluateResponse,
	RuntimeTaskSessionSummary,
} from "../core/api-contract";
import { createAutoContinueJudge } from "./auto-continue-judge-factory";
import type { AutoContinueRecord } from "./auto-continue-record";
import { evaluateAutoContinue, toAutoContinueRecord } from "./auto-continue-service";
import { loadAutoContinueSettings, resolveAutoContinueApiKey } from "./auto-continue-settings";

/** The slice of a session owner (Cline service or PTY manager) auto-continue needs. */
export interface AutoContinueSessionOwner {
	getSummary(taskId: string): RuntimeTaskSessionSummary | null;
	recordAutoContinueDecision(taskId: string, record: AutoContinueRecord): RuntimeTaskSessionSummary | null;
}

export interface EvaluateAutoContinueHandlerInput {
	request: RuntimeAutoContinueEvaluateRequest;
	/** Either session implementation may own the task; the first one that knows it wins. */
	owners: readonly AutoContinueSessionOwner[];
	/** The main Cline provider's key when that connection is OpenRouter, else null. */
	sharedOpenRouterApiKey: string | null;
}

function failure(error: string): RuntimeAutoContinueEvaluateResponse {
	return {
		ok: false,
		action: null,
		reason: null,
		source: null,
		prompt: null,
		attempt: null,
		costUsd: null,
		error,
	};
}

export async function handleEvaluateAutoContinue(
	input: EvaluateAutoContinueHandlerInput,
): Promise<RuntimeAutoContinueEvaluateResponse> {
	const settings = loadAutoContinueSettings();
	const recordDecision = (record: AutoContinueRecord): boolean =>
		input.owners.some((owner) => owner.recordAutoContinueDecision(input.request.taskId, record) !== null);

	let decision: Awaited<ReturnType<typeof evaluateAutoContinue>>;
	try {
		// The summary is the runtime's own view of the task, which is why the decision does not
		// depend on what the browser sent. Reading it inside the try keeps a session that has
		// vanished mid-evaluation on the same failure path as a judge that cannot be reached.
		const summary =
			input.owners.map((owner) => owner.getSummary(input.request.taskId)).find((candidate) => candidate) ?? null;
		decision = await evaluateAutoContinue({
			request: input.request,
			summary,
			enabled: settings.enabled,
			nudgeBudget: settings.nudgeBudget,
			judge: createAutoContinueJudge({
				provider: settings.provider,
				apiKey: resolveAutoContinueApiKey(settings, {
					sharedOpenRouterApiKey: input.sharedOpenRouterApiKey,
				}),
				model: settings.model,
				finishedThreshold: settings.finishedThreshold,
			}),
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		// Fail closed, but say so: an invisible `stop` is what made a broken loop look like an idle one.
		recordDecision({ action: "stop", reason: "evaluate_failed", source: "heuristic", costUsd: null, error: message });
		return failure(message);
	}

	if (!recordDecision(toAutoContinueRecord(decision))) {
		return failure("Task session is not available to record the auto-continue decision.");
	}

	return {
		ok: true,
		action: decision.action,
		reason: decision.reason,
		source: decision.source,
		prompt: decision.prompt ?? null,
		attempt: decision.attempt ?? null,
		costUsd: decision.costUsd ?? null,
		error: null,
	};
}
