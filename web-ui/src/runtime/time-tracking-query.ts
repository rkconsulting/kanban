// Browser-side query helpers for task time tracking.
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type {
	RuntimeTaskTimeGenerateRequest,
	RuntimeTaskTimeGenerateResponse,
	RuntimeTaskTimeResponse,
	RuntimeTaskTimeSaveReportRequest,
	RuntimeTaskTimeViewResponse,
	RuntimeTimeTrackingSettings,
	RuntimeTimeTrackingSettingsSaveRequest,
} from "@/runtime/types";

export async function fetchTaskTime(workspaceId: string | null, taskId: string): Promise<RuntimeTaskTimeResponse> {
	return await getRuntimeTrpcClient(workspaceId).timeTracking.get.query({ taskId });
}

/** Focused-viewer heartbeat; `flush` persists immediately (unmount, hidden tab). */
export async function recordTaskViewTime(
	workspaceId: string | null,
	input: {
		taskId: string;
		deltaMs: number;
		flush?: boolean;
		sessionId?: string;
		sessionStartedAt?: number;
	},
): Promise<RuntimeTaskTimeViewResponse> {
	return await getRuntimeTrpcClient(workspaceId).timeTracking.recordView.mutate(input);
}

/** Starts an out-of-band report generation; the dialog polls `fetchTaskTime` for the result. */
export async function generateTaskTimeReport(
	workspaceId: string | null,
	input: RuntimeTaskTimeGenerateRequest,
): Promise<RuntimeTaskTimeGenerateResponse> {
	return await getRuntimeTrpcClient(workspaceId).timeTracking.generateReport.mutate(input);
}

/** Replaces the text of the current report with a manual edit. */
export async function saveTaskTimeReportText(
	workspaceId: string | null,
	input: RuntimeTaskTimeSaveReportRequest,
): Promise<RuntimeTaskTimeResponse> {
	return await getRuntimeTrpcClient(workspaceId).timeTracking.saveReport.mutate(input);
}

export async function fetchTimeTrackingSettings(): Promise<RuntimeTimeTrackingSettings> {
	return await getRuntimeTrpcClient(null).timeTracking.getSettings.query();
}

export async function saveTimeTrackingSettings(
	input: RuntimeTimeTrackingSettingsSaveRequest,
): Promise<RuntimeTimeTrackingSettings> {
	return await getRuntimeTrpcClient(null).timeTracking.saveSettings.mutate(input);
}
