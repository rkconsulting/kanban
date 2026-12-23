// tRPC wrappers for the auto-continue settings, diagnostics and per-task switch.
//
// The trigger is runtime-side, so nothing here sends a prompt: the runtime decides, nudges and
// records the delivery. Kept in one module so the settings store and the settings panel cannot
// drift on payload shape, and so the OpenRouter key is only ever part of a *save* payload — the
// runtime never sends it back.

import type { RuntimeAutoContinueDecisionsProvider, RuntimeAutoContinueDiagnostics } from "@runtime-contract";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";

export interface AutoContinueSettingsView {
	enabled: boolean;
	/** Ask the judge before nudging; off leaves the agent's own report as the only gate. */
	judgeConfirmationEnabled: boolean;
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
	judgeConfirmationEnabled?: boolean;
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

export async function fetchAutoContinueDiagnostics(projectId: string | null): Promise<RuntimeAutoContinueDiagnostics> {
	return await getRuntimeTrpcClient(projectId).runtime.getAutoContinueDiagnostics.query();
}

/**
 * The user's "don't nudge this card again" switch, for one task.
 *
 * The flag lives on the task's session summary (runtime-side), not in this browser: a reload, a
 * second browser or a runtime restart must not re-enable a loop the user stopped. Resolves false
 * when the task has no session for the runtime to stamp.
 */
export async function setTaskAutoContinueDisabled(
	projectId: string | null,
	taskId: string,
	disabled: boolean,
): Promise<boolean> {
	return await getRuntimeTrpcClient(projectId).runtime.setTaskAutoContinueDisabled.mutate({ taskId, disabled });
}
