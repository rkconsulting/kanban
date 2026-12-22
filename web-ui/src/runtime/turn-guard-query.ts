// tRPC wrappers for the turn guard (spend steps + repeated tool calls).
//
// Kept in one module so the settings panel and the confirmation dialog cannot drift on payload
// shape: the settings are machine-wide (no workspace scope) while a confirmation is a task action
// scoped to the project the card lives in.

import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type {
	RuntimeTaskGuardConfirmResponse,
	RuntimeTurnGuardSettings,
	RuntimeTurnGuardSettingsSaveRequest,
} from "@/runtime/types";

export async function fetchTurnGuardSettings(): Promise<RuntimeTurnGuardSettings> {
	return await getRuntimeTrpcClient(null).runtime.getTurnGuardSettings.query();
}

export async function saveTurnGuardSettings(
	patch: RuntimeTurnGuardSettingsSaveRequest,
): Promise<RuntimeTurnGuardSettings> {
	return await getRuntimeTrpcClient(null).runtime.saveTurnGuardSettings.mutate(patch);
}

export async function confirmTaskGuard(
	workspaceId: string | null,
	taskId: string,
): Promise<RuntimeTaskGuardConfirmResponse> {
	return await getRuntimeTrpcClient(workspaceId).runtime.confirmTaskGuard.mutate({ taskId });
}

/**
 * Sends the turn's next message. The confirmation only raises the allowance, so resuming is the
 * ordinary send — the same one the composer's Continue performs.
 */
export async function sendTaskMessage(
	workspaceId: string | null,
	taskId: string,
	text: string,
): Promise<{ ok: boolean; error?: string }> {
	const result = await getRuntimeTrpcClient(workspaceId).runtime.sendTaskChatMessage.mutate({
		taskId,
		text,
	});
	return result.ok ? { ok: true } : { ok: false, ...(result.error ? { error: result.error } : {}) };
}
