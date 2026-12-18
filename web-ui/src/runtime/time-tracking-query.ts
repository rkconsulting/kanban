// Browser-side query helpers for task time tracking.
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type {
	RuntimeTaskTimeFinalizeRequest,
	RuntimeTaskTimeFinalizeResponse,
	RuntimeTaskTimeResponse,
	RuntimeTaskTimeViewResponse,
	RuntimeTimeTrackingSettings,
	RuntimeTimeTrackingSettingsSaveRequest,
} from "@/runtime/types";

export async function fetchTaskTime(workspaceId: string | null, taskId: string): Promise<RuntimeTaskTimeResponse> {
	return await getRuntimeTrpcClient(workspaceId).timeTracking.get.query({ taskId });
}

/** Focused-detail-view heartbeat; `flush` persists immediately (blur, unmount). */
export async function recordTaskViewTime(
	workspaceId: string | null,
	input: { taskId: string; deltaMs: number; flush?: boolean },
): Promise<RuntimeTaskTimeViewResponse> {
	return await getRuntimeTrpcClient(workspaceId).timeTracking.recordView.mutate(input);
}

export async function recordBeforeTaskTime(
	workspaceId: string | null,
	input: { taskId: string; ms: number },
): Promise<RuntimeTaskTimeViewResponse> {
	return await getRuntimeTrpcClient(workspaceId).timeTracking.recordBeforeTaskTime.mutate(input);
}

export async function finalizeTaskTime(
	workspaceId: string | null,
	input: RuntimeTaskTimeFinalizeRequest,
): Promise<RuntimeTaskTimeFinalizeResponse> {
	return await getRuntimeTrpcClient(workspaceId).timeTracking.finalize.mutate(input);
}

export async function fetchTimeTrackingSettings(): Promise<RuntimeTimeTrackingSettings> {
	return await getRuntimeTrpcClient(null).timeTracking.getSettings.query();
}

export async function saveTimeTrackingSettings(
	input: RuntimeTimeTrackingSettingsSaveRequest,
): Promise<RuntimeTimeTrackingSettings> {
	return await getRuntimeTrpcClient(null).timeTracking.saveSettings.mutate(input);
}
