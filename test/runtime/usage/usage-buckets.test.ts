import { describe, expect, it } from "vitest";

import {
	addUsageContribution,
	contributionFromSample,
	emptyUsageBucket,
	mergeUsageBuckets,
	sumUsageTotals,
	usageBucketKey,
} from "../../../src/usage/usage-buckets";

const seed = {
	kind: "agent" as const,
	providerId: "openrouter",
	modelId: "deepseek/deepseek-v3.2",
	workspacePath: "/repo/one",
};

function sample(overrides: Partial<Parameters<typeof contributionFromSample>[0]> = {}) {
	return {
		at: 1_700_000_000_000,
		kind: "agent" as const,
		providerId: seed.providerId,
		modelId: seed.modelId,
		workspacePath: seed.workspacePath,
		inputTokens: 1000,
		outputTokens: 200,
		cacheReadTokens: 800,
		cacheWriteTokens: 10,
		costDeltaUsd: 0.5,
		...overrides,
	};
}

describe("usage buckets", () => {
	it("keys a bucket by kind, provider, model and project", () => {
		const key = usageBucketKey(seed);
		expect(key).toBe(`agent|openrouter|deepseek/deepseek-v3.2|${usageBucketKey(seed).split("|")[3]}`);
		expect(usageBucketKey({ ...seed, workspacePath: null })).toBe("agent|openrouter|deepseek/deepseek-v3.2|-");
		expect(usageBucketKey({ ...seed, kind: "auxiliary" })).not.toBe(key);
	});

	it("accumulates a contribution into its bucket", () => {
		const bucket = addUsageContribution(emptyUsageBucket(seed), contributionFromSample(sample(), 0.5));
		expect(bucket.requests).toBe(1);
		expect(bucket.unpricedRequests).toBe(0);
		expect(bucket.inputTokens).toBe(1000);
		expect(bucket.outputTokens).toBe(200);
		expect(bucket.costUsd).toBe(0.5);
		expect(bucket.rateSamples).toBe(0);
	});

	it("counts a request with no price as unpriced instead of free", () => {
		const bucket = addUsageContribution(emptyUsageBucket(seed), contributionFromSample(sample(), null));
		expect(bucket.requests).toBe(1);
		expect(bucket.unpricedRequests).toBe(1);
		expect(bucket.costUsd).toBeNull();
		const totals = sumUsageTotals([bucket]);
		expect(totals.costUsd).toBeNull();
		expect(totals.unpricedRequests).toBe(1);
	});

	it("keeps a priced total when an unpriced request is added to it", () => {
		let bucket = addUsageContribution(emptyUsageBucket(seed), contributionFromSample(sample(), 0.25));
		bucket = addUsageContribution(bucket, contributionFromSample(sample(), null));
		expect(bucket.costUsd).toBe(0.25);
		expect(bucket.unpricedRequests).toBe(1);
	});

	it("measures a rate only when the sample carries both a window and tokens", () => {
		const measured = addUsageContribution(
			emptyUsageBucket(seed),
			contributionFromSample(sample({ rateWindowMs: 2000, rateOutputTokens: 200 }), 0.1),
		);
		expect(measured.rateSamples).toBe(1);
		const totals = sumUsageTotals([measured]);
		expect(totals.rate?.value).toBe(100);

		const unmeasured = addUsageContribution(
			emptyUsageBucket(seed),
			contributionFromSample(sample({ rateWindowMs: null, rateOutputTokens: null }), 0.1),
		);
		expect(sumUsageTotals([unmeasured]).rate).toBeNull();
	});

	it("merges two buckets of the same identity by summing, and weights the rate", () => {
		const first = addUsageContribution(
			emptyUsageBucket(seed),
			contributionFromSample(sample({ rateWindowMs: 1000, rateOutputTokens: 100 }), 0.1),
		);
		const second = addUsageContribution(
			emptyUsageBucket(seed),
			contributionFromSample(sample({ rateWindowMs: 3000, rateOutputTokens: 300 }), 0.2),
		);
		const merged = mergeUsageBuckets(first, second);
		expect(merged.requests).toBe(2);
		expect(merged.rateSamples).toBe(2);
		expect(sumUsageTotals([merged]).rate?.value).toBe(100);
		expect(merged.costUsd).toBeCloseTo(0.3, 6);
	});

	it("never turns an unmeasured scope into zero tokens per second", () => {
		const totals = sumUsageTotals([]);
		expect(totals.rate).toBeNull();
		expect(totals.costUsd).toBeNull();
		expect(totals.requests).toBe(0);
	});
});
