// Builds the tier-1 auto-continue judge for the configured decisions provider.
//
// Kept separate from `jev-auto-continue-judge.ts` so the judge stays provider-agnostic (it only
// sees a `DecisionsClient`) and the provider choices live in one place. Returns null when no key
// is available, which lets the caller skip judging rather than handle an error.

import type { RuntimeAutoContinueDecisionsProvider } from "../core/api-contract";
import type { AutoContinueJudge } from "./auto-continue-judge";
import { createDecisionsClient } from "./decisions-client";
import { DECISIONS_PROVIDER_PROFILES } from "./decisions-provider";
import { createJevAutoContinueJudge } from "./jev-auto-continue-judge";

export interface AutoContinueJudgeFactoryOptions {
	provider: RuntimeAutoContinueDecisionsProvider;
	/** Effective key for `provider`; a blank or null key disables tier 1. */
	apiKey: string | null;
	model: string;
	finishedThreshold: number;
}

export function createAutoContinueJudge(options: AutoContinueJudgeFactoryOptions): AutoContinueJudge | null {
	const apiKey = options.apiKey?.trim() ?? "";
	if (!apiKey) {
		return null;
	}

	const profile = DECISIONS_PROVIDER_PROFILES[options.provider];
	const client = createDecisionsClient({
		apiKey,
		url: profile.endpoint,
		includeSessionId: profile.acceptsSessionId,
		...(profile.attributionTitle ? { appTitle: profile.attributionTitle } : {}),
	});

	return createJevAutoContinueJudge({
		client,
		model: options.model,
		finishedThreshold: options.finishedThreshold,
	});
}
