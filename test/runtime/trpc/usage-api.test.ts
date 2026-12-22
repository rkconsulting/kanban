import { describe, expect, it, vi } from "vitest";

import type { RuntimeUsageOverviewResponse } from "../../../src/core/api-contract";
import { createUsageApi } from "../../../src/trpc/usage-api";
import type { UsageRecorder } from "../../../src/usage/usage-recorder";

function overviewFor(range: RuntimeUsageOverviewResponse["range"]): RuntimeUsageOverviewResponse {
	const totals = {
		requests: 0,
		unpricedRequests: 0,
		inputTokens: 0,
		outputTokens: 0,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		costUsd: null,
		rate: null,
	};
	return {
		generatedAt: 1,
		range,
		historyStart: null,
		storePath: "/tmp/usage",
		today: { totals, previous: null },
		week: { totals, previous: null },
		series: [],
		byProvider: [],
		byModel: [],
		byProject: [],
	};
}

describe("usage api", () => {
	it("defaults to the week range", async () => {
		const readOverview = vi.fn(async (range: RuntimeUsageOverviewResponse["range"]) => overviewFor(range));
		const recorder: UsageRecorder = {
			record: vi.fn(),
			readOverview,
			flush: vi.fn(async () => undefined),
			dispose: vi.fn(),
		};
		const api = createUsageApi({ recorder });
		const response = await api.getOverview({});
		expect(readOverview).toHaveBeenCalledWith("week");
		expect(response.range).toBe("week");
	});

	it("passes an explicit range through", async () => {
		const readOverview = vi.fn(async (range: RuntimeUsageOverviewResponse["range"]) => overviewFor(range));
		const api = createUsageApi({
			recorder: { record: vi.fn(), readOverview, flush: vi.fn(async () => undefined), dispose: vi.fn() },
		});
		expect((await api.getOverview({ range: "quarter" })).range).toBe("quarter");
	});
});
