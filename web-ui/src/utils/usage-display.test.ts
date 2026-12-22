import { describe, expect, it } from "vitest";

import type { RuntimeUsageRate } from "@/runtime/types";
import {
	buildUsageSpendTitle,
	describeUnpricedRequests,
	formatUsageRate,
	formatUsageSpend,
	resolveUsageCostTrend,
	resolveUsageRateTrend,
} from "@/utils/usage-display";

function rate(value: number, samples: number, outputTokens = 4000): RuntimeUsageRate {
	return { value, outputTokens, windowMs: Math.round((outputTokens / value) * 1000), samples };
}

describe("usage display", () => {
	it("renders a spend figure, a sub-cent figure and an unknown one", () => {
		expect(formatUsageSpend(1.234)).toBe("$1.23");
		expect(formatUsageSpend(0.004)).toBe("<$0.01");
		expect(formatUsageSpend(0)).toBe("$0.00");
		// Nothing priced is unknown, never a confident zero.
		expect(formatUsageSpend(null)).toBe("—");
		expect(formatUsageSpend(undefined)).toBe("—");
	});

	it("resolves a cost trend only when both sides are known and non-zero", () => {
		expect(resolveUsageCostTrend(12, 10)).toEqual({ direction: "up", percent: 20, label: "+20%" });
		expect(resolveUsageCostTrend(8, 10)).toEqual({ direction: "down", percent: -20, label: "-20%" });
		expect(resolveUsageCostTrend(10, 10)).toEqual({ direction: "flat", percent: 0, label: "0%" });
		expect(resolveUsageCostTrend(10, 0)).toBeNull();
		expect(resolveUsageCostTrend(null, 10)).toBeNull();
		expect(resolveUsageCostTrend(10, null)).toBeNull();
	});

	it("suppresses a rate trend without enough of a sample on both sides", () => {
		expect(resolveUsageRateTrend(rate(50, 8), rate(40, 8))).toEqual({ direction: "up", percent: 25, label: "+25%" });
		// Too few requests…
		expect(resolveUsageRateTrend(rate(50, 2), rate(40, 8))).toBeNull();
		// …or too few generated tokens, even with many requests.
		expect(resolveUsageRateTrend(rate(50, 8, 100), rate(40, 8, 4000))).toBeNull();
		expect(resolveUsageRateTrend(null, rate(40, 8))).toBeNull();
	});

	it("formats a measured rate and hides an unmeasured one", () => {
		expect(formatUsageRate(rate(38.24, 4))).toBe("38.2 tok/s");
		expect(formatUsageRate(null)).toBeNull();
	});

	it("describes unpriced requests only when there are any", () => {
		const totals = {
			requests: 3,
			unpricedRequests: 1,
			inputTokens: 0,
			outputTokens: 0,
			cacheReadTokens: 0,
			cacheWriteTokens: 0,
			costUsd: null,
			rate: null,
		};
		expect(describeUnpricedRequests(totals)).toBe("1 request had no price reported");
		expect(describeUnpricedRequests({ ...totals, unpricedRequests: 2 })).toBe("2 requests had no price reported");
		expect(describeUnpricedRequests({ ...totals, unpricedRequests: 0 })).toBeNull();
	});

	it("explains the pill's comparison basis in its title", () => {
		const title = buildUsageSpendTitle({
			todayUsd: 2,
			todayPreviousUsd: 1,
			weekUsd: 9,
			weekPreviousUsd: 10,
		});
		expect(title).toContain("Today: $2.00 (+100% vs yesterday at this time)");
		expect(title).toContain("This week: $9.00 (-10% vs the same span last week)");
	});

	it("omits a trend from the title when there is nothing to compare", () => {
		const title = buildUsageSpendTitle({ todayUsd: 2, todayPreviousUsd: 0, weekUsd: null, weekPreviousUsd: null });
		expect(title).toContain("Today: $2.00");
		expect(title).not.toContain("vs yesterday");
		expect(title).toContain("This week: —");
	});
});
