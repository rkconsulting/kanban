// Browser-side query helpers for a project's linked projects.
//
// A link is machine-local and belongs to the project, so these calls are workspace-scoped and
// carry no task id: they are the same for every task in the project.
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type { RuntimeLinkedProjectsResponse } from "@/runtime/types";

export async function fetchLinkedProjects(workspaceId: string | null): Promise<RuntimeLinkedProjectsResponse> {
	return await getRuntimeTrpcClient(workspaceId).workspace.getLinkedProjects.query();
}

export async function saveLinkedProjects(
	workspaceId: string | null,
	input: {
		links: Array<{ projectId: string; label?: string }>;
		handoffSettings?: RuntimeLinkedProjectsResponse["handoffSettings"];
	},
): Promise<RuntimeLinkedProjectsResponse> {
	return await getRuntimeTrpcClient(workspaceId).workspace.saveLinkedProjects.mutate(input);
}
