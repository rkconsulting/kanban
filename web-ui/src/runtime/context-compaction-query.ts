// tRPC wrapper for the runtime's manual compaction.
//
// The runtime rewrites the task's persisted history and restarts the session on the compacted copy,
// so the response carries both the outcome (including why nothing happened) and the new summary.
import type { RuntimeTaskContextCompactResponse } from "@runtime-contract";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";

export async function compactTaskContext(
	workspaceId: string,
	taskId: string,
): Promise<RuntimeTaskContextCompactResponse> {
	return await getRuntimeTrpcClient(workspaceId).runtime.compactTaskSession.mutate({ taskId });
}
