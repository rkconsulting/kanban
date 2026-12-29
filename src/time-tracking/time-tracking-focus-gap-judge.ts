// The optional judge for inferred between-session user time.
//
// A gap inside the deterministic bounds is plausible work, so the plain rule counts it. Jev is
// asked once per gap and may only take the gap back (it is never allowed to admit an
// out-of-bounds gap, which the bounds already refused). Reuses the auto-continue provider profile
// and key resolution, so the user configures the Decisions provider once.
import { loadAutoContinueSettings, resolveAutoContinueApiKey } from "../auto-continue/auto-continue-settings";
import type { DecisionsClient, DecisionsQuestion } from "../auto-continue/decisions-client";
import { createDecisionsClient } from "../auto-continue/decisions-client";
import { DECISIONS_PROVIDER_PROFILES } from "../auto-continue/decisions-provider";

export const FOCUS_GAP_QUESTION_KEY = "gap_is_task_work";
/** P(gap is task work) at or above this counts the gap. A strict-but-equal default: half. */
export const DEFAULT_FOCUS_GAP_THRESHOLD = 0.5;

export interface FocusGapJudgeRequest {
	taskTitle: string;
	taskPrompt: string;
	gapMs: number;
	/** What was happening around the gap: the last agent line and the user's next message. */
	context: string;
}

/** `true` counts the gap, `false` rejects it, `null` is "no opinion" (the bounds decide). */
export type FocusGapJudge = (request: FocusGapJudgeRequest) => Promise<boolean | null>;

export function buildFocusGapQuestion(): DecisionsQuestion {
	return {
		type: "noul",
		instructions:
			"The user closed this task's transcript and came back to it later. Is the time in between plausibly time they spent on this task (a manual deployment step, a rebuild, a test in a browser), rather than time away from it?",
		criteria: {
			true: "The gap's length and the surrounding context fit a work step of this task: a deployment, a rebuild, a test run, a related edit elsewhere.",
			false: "The gap reads as time away from the task: an overnight break, a meeting, or a stretch unrelated to this task's scope.",
		},
	};
}

function buildState(request: FocusGapJudgeRequest): Record<string, unknown> {
	return {
		task_title: request.taskTitle,
		task_prompt: request.taskPrompt,
		gap_minutes: Math.round(request.gapMs / 60_000),
		context: request.context,
	};
}

export function createFocusGapJudge(options: {
	client: DecisionsClient;
	model: string;
	threshold?: number;
}): FocusGapJudge {
	const threshold = options.threshold ?? DEFAULT_FOCUS_GAP_THRESHOLD;
	return async (request) => {
		const response = await options.client.create({
			model: options.model,
			state: buildState(request),
			questions: { [FOCUS_GAP_QUESTION_KEY]: buildFocusGapQuestion() },
		});
		const answer = response.answers[FOCUS_GAP_QUESTION_KEY];
		// A refusal, a missing answer or an unexpected type is "no opinion": the bounds stand.
		if (!answer || answer.type !== "noul") {
			return null;
		}
		return answer.noul >= threshold;
	};
}

/**
 * Builds the judge from the shared Decisions settings; null when there is no key, which means the
 * deterministic bounds are the only rule (not an error).
 */
export function createConfiguredFocusGapJudge(deps: {
	getSharedOpenRouterApiKey: () => string | null;
}): FocusGapJudge | null {
	const settings = loadAutoContinueSettings();
	const apiKey = resolveAutoContinueApiKey(settings, {
		sharedOpenRouterApiKey: deps.getSharedOpenRouterApiKey(),
	});
	if (!apiKey) {
		return null;
	}
	const profile = DECISIONS_PROVIDER_PROFILES[settings.provider];
	const client = createDecisionsClient({
		apiKey,
		url: profile.endpoint,
		includeSessionId: profile.acceptsSessionId,
		...(profile.attributionTitle ? { appTitle: profile.attributionTitle } : {}),
	});
	return createFocusGapJudge({ client, model: settings.model });
}
