// Browser-side query helpers for repo-local project memory.
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type {
	RuntimeProjectMemoryJobResponse,
	RuntimeProjectMemoryResponse,
	RuntimeProjectMemorySettingsSaveRequest,
} from "@/runtime/types";

export async function fetchProjectMemory(workspaceId: string | null): Promise<RuntimeProjectMemoryResponse> {
	return await getRuntimeTrpcClient(workspaceId).memory.get.query();
}

export async function saveProjectMemory(
	workspaceId: string | null,
	content: string,
): Promise<RuntimeProjectMemoryResponse> {
	return await getRuntimeTrpcClient(workspaceId).memory.save.mutate({ content });
}

export async function saveProjectMemorySettings(
	workspaceId: string | null,
	input: RuntimeProjectMemorySettingsSaveRequest,
): Promise<RuntimeProjectMemoryResponse> {
	return await getRuntimeTrpcClient(workspaceId).memory.saveSettings.mutate(input);
}

export async function consolidateProjectMemory(workspaceId: string | null): Promise<RuntimeProjectMemoryJobResponse> {
	return await getRuntimeTrpcClient(workspaceId).memory.consolidate.mutate();
}

export async function compactProjectMemory(workspaceId: string | null): Promise<RuntimeProjectMemoryJobResponse> {
	return await getRuntimeTrpcClient(workspaceId).memory.compact.mutate();
}
