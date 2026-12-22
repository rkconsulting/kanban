// Browser-side query helper for the machine-wide usage ledger.
//
// Deliberately workspace-less: the ledger describes this install, so the client asks for it without a
// project scope (the runtime resolves everything else from the request's workspace header).
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type { RuntimeUsageOverviewResponse, RuntimeUsageRange } from "@/runtime/types";

export async function fetchUsageOverview(range: RuntimeUsageRange): Promise<RuntimeUsageOverviewResponse> {
	return await getRuntimeTrpcClient(null).usage.getOverview.query({ range });
}
