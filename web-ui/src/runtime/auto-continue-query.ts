// tRPC wrappers for the auto-continue endpoints.
//
// Kept in one module so the hook and the settings panel cannot drift on payload shape, and so the
// OpenRouter key is only ever part of a *save* payload — the runtime never sends it back.

import type {
	RuntimeAutoContinueDecisionsProvider,
	RuntimeAutoContinueEvaluateRequest,
	RuntimeAutoContinueEvaluateResponse,
} from "@runtime-contract";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";

export interface AutoContinueSettingsView {
	enabled: boolean;
	provider: RuntimeAutoContinueDecisionsProvider;
	openRouterApiKeyConfigured: boolean;
	/** The OpenRouter key comes from the main Cline provider connection. */
	openRouterApiKeyShared: boolean;
	typeSafeApiKeyConfigured: boolean;
	model: string;
	finishedThreshold: number;
	nudgeBudget: number;
}

export interface AutoContinueSettingsPatch {
	enabled?: boolean;
	provider?: RuntimeAutoContinueDecisionsProvider;
	openRouterApiKey?: string | null;
	typeSafeApiKey?: string | null;
	model?: string;
	finishedThreshold?: number;
	nudgeBudget?: number;
}

export async function fetchAutoContinueSettings(projectId: string | null): Promise<AutoContinueSettingsView> {
	return await getRuntimeTrpcClient(projectId).runtime.getAutoContinueSettings.query();
}

export async function saveAutoContinueSettings(
	projectId: string | null,
	patch: AutoContinueSettingsPatch,
): Promise<AutoContinueSettingsView> {
	return await getRuntimeTrpcClient(projectId).runtime.saveAutoContinueSettings.mutate(patch);
}

export async function requestAutoContinueDecision(
	projectId: string | null,
	request: RuntimeAutoContinueEvaluateRequest,
): Promise<RuntimeAutoContinueEvaluateResponse> {
	return await getRuntimeTrpcClient(projectId).runtime.evaluateAutoContinue.mutate(request);
}
