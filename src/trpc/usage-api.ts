// The runtime-facing surface for the usage ledger.
//
// One query answers everything the spend readout needs: today and this week (with their comparable
// predecessors), the charted series and the provider/model/project breakdowns. The ledger itself
// lives in `src/usage/`, so this stays a seam rather than a second place that knows the maths.
import type { RuntimeUsageOverviewRequest, RuntimeUsageOverviewResponse } from "../core/api-contract";
import type { UsageRecorder } from "../usage/usage-recorder";

export interface UsageApiDeps {
	recorder: UsageRecorder;
}

export interface UsageApi {
	getOverview(input: RuntimeUsageOverviewRequest): Promise<RuntimeUsageOverviewResponse>;
}

export function createUsageApi(deps: UsageApiDeps): UsageApi {
	return {
		async getOverview(input) {
			return await deps.recorder.readOverview(input.range ?? "week");
		},
	};
}
