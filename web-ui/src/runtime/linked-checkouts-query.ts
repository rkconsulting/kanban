// Browser-side query helpers for a task's granted checkouts.
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type { RuntimeLinkedCheckoutPublishResponse, RuntimeLinkedCheckoutsResponse } from "@/runtime/types";

export async function fetchLinkedCheckouts(
	workspaceId: string | null,
	taskId: string,
): Promise<RuntimeLinkedCheckoutsResponse> {
	return await getRuntimeTrpcClient(workspaceId).workspace.getLinkedCheckouts.query({ taskId });
}

export async function setLinkedCheckoutEnabled(
	workspaceId: string | null,
	input: { taskId: string; label: string; enabled: boolean },
): Promise<RuntimeLinkedCheckoutsResponse> {
	return await getRuntimeTrpcClient(workspaceId).workspace.setLinkedCheckoutEnabled.mutate(input);
}

export async function publishLinkedCheckouts(
	workspaceId: string | null,
	input: { taskId: string; label?: string },
): Promise<RuntimeLinkedCheckoutPublishResponse> {
	return await getRuntimeTrpcClient(workspaceId).workspace.publishLinkedCheckouts.mutate(input);
}
