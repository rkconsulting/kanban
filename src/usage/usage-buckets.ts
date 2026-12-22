// The unit the usage ledger stores: one day × kind × provider × model × project.
//
// Everything the overview reports — a day's total, a provider's total, a model's total, a project's
// total, a period's total — is a group-by over these buckets, so nothing is stored twice. The rate is
// kept as its own numerator/denominator pair (`Σ outputTokens`, `Σ windowMs`) because a weighted
// average can only be merged by summing those, never by averaging finished rates.
import { z } from "zod";

import type { RuntimeUsageTotals } from "../core/api-contract";
import { resolveUsageProjectKey } from "./usage-paths";

/**
 * One completed model request, as the event adapter saw it.
 *
 * `costDeltaUsd` is the provider's per-request price and `runCostTotalUsd` its running total for the
 * agent run; the recorder uses the second only to recover a price when the first is missing, which is
 * the one case where a genuinely priced request would otherwise count as unpriced.
 */
export interface UsageSample {
	at: number;
	kind: "agent" | "auxiliary";
	providerId: string;
	modelId: string;
	/** Repository the request was made for; null for calls that belong to no project. */
	workspacePath: string | null;
	/** Task the request belongs to; only used to track a run's cost total, never stored. */
	taskId?: string | null;
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	costDeltaUsd: number | null;
	runCostTotalUsd?: number | null;
	rateWindowMs?: number | null;
	rateOutputTokens?: number | null;
}

export const usageBucketSchema = z.object({
	kind: z.enum(["agent", "auxiliary"]),
	providerId: z.string(),
	modelId: z.string(),
	workspacePath: z.string().nullable(),
	requests: z.number().int().nonnegative(),
	unpricedRequests: z.number().int().nonnegative(),
	inputTokens: z.number().int().nonnegative(),
	outputTokens: z.number().int().nonnegative(),
	cacheReadTokens: z.number().int().nonnegative(),
	cacheWriteTokens: z.number().int().nonnegative(),
	costUsd: z.number().nonnegative().nullable(),
	rateOutputTokens: z.number().int().nonnegative(),
	rateWindowMs: z.number().int().nonnegative(),
	rateSamples: z.number().int().nonnegative(),
});
export type UsageBucket = z.infer<typeof usageBucketSchema>;

/** What one request adds to a bucket, after the recorder has settled its cost. */
export interface UsageContribution {
	requests: number;
	unpricedRequests: number;
	inputTokens: number;
	outputTokens: number;
	cacheReadTokens: number;
	cacheWriteTokens: number;
	/** Null when this request had no price; it then only moves `unpricedRequests`. */
	costUsd: number | null;
	rateOutputTokens: number;
	rateWindowMs: number;
	rateSamples: number;
}

function toCount(value: number | null | undefined): number {
	return typeof value === "number" && Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

/** Six decimals is sub-cent precision; more would only bloat the file with float noise. */
export function roundUsageCost(value: number): number {
	return Math.round(value * 1_000_000) / 1_000_000;
}

export function usageBucketKey(bucket: Pick<UsageBucket, "kind" | "providerId" | "modelId" | "workspacePath">): string {
	const project = bucket.workspacePath ? resolveUsageProjectKey(bucket.workspacePath) : "-";
	return `${bucket.kind}|${bucket.providerId}|${bucket.modelId}|${project}`;
}

export function emptyUsageBucket(
	seed: Pick<UsageBucket, "kind" | "providerId" | "modelId" | "workspacePath">,
): UsageBucket {
	return {
		...seed,
		requests: 0,
		unpricedRequests: 0,
		inputTokens: 0,
		outputTokens: 0,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		costUsd: null,
		rateOutputTokens: 0,
		rateWindowMs: 0,
		rateSamples: 0,
	};
}

/** Turns a sample into a contribution; the recorder is what decides the cost it carries. */
export function contributionFromSample(sample: UsageSample, costUsd: number | null): UsageContribution {
	const rateWindowMs = toCount(sample.rateWindowMs);
	const rateOutputTokens = toCount(sample.rateOutputTokens);
	const measured = rateWindowMs > 0 && rateOutputTokens > 0;
	return {
		requests: 1,
		unpricedRequests: costUsd === null ? 1 : 0,
		inputTokens: toCount(sample.inputTokens),
		outputTokens: toCount(sample.outputTokens),
		cacheReadTokens: toCount(sample.cacheReadTokens),
		cacheWriteTokens: toCount(sample.cacheWriteTokens),
		costUsd,
		rateOutputTokens: measured ? rateOutputTokens : 0,
		rateWindowMs: measured ? rateWindowMs : 0,
		rateSamples: measured ? 1 : 0,
	};
}

/** Adds a contribution to a bucket. `current` carries the identity, so it is never defaulted. */
export function addUsageContribution(current: UsageBucket, next: UsageContribution): UsageBucket {
	const base = current;
	return {
		...base,
		requests: base.requests + next.requests,
		unpricedRequests: base.unpricedRequests + next.unpricedRequests,
		inputTokens: base.inputTokens + next.inputTokens,
		outputTokens: base.outputTokens + next.outputTokens,
		cacheReadTokens: base.cacheReadTokens + next.cacheReadTokens,
		cacheWriteTokens: base.cacheWriteTokens + next.cacheWriteTokens,
		costUsd: next.costUsd === null ? base.costUsd : roundUsageCost((base.costUsd ?? 0) + next.costUsd),
		rateOutputTokens: base.rateOutputTokens + next.rateOutputTokens,
		rateWindowMs: base.rateWindowMs + next.rateWindowMs,
		rateSamples: base.rateSamples + next.rateSamples,
	};
}

export function mergeUsageBuckets(left: UsageBucket, right: UsageBucket): UsageBucket {
	return addUsageContribution(left, {
		requests: right.requests,
		unpricedRequests: right.unpricedRequests,
		inputTokens: right.inputTokens,
		outputTokens: right.outputTokens,
		cacheReadTokens: right.cacheReadTokens,
		cacheWriteTokens: right.cacheWriteTokens,
		costUsd: right.costUsd,
		rateOutputTokens: right.rateOutputTokens,
		rateWindowMs: right.rateWindowMs,
		rateSamples: right.rateSamples,
	});
}

/**
 * Sums buckets into the totals a readout shows.
 *
 * `costUsd` stays null when no bucket was priced, and the weighted rate stays null when nothing could
 * be measured — an unmeasured scope must not read as "0 tokens/sec".
 */
export function sumUsageTotals(buckets: Iterable<UsageBucket>): RuntimeUsageTotals {
	let requests = 0;
	let unpricedRequests = 0;
	let inputTokens = 0;
	let outputTokens = 0;
	let cacheReadTokens = 0;
	let cacheWriteTokens = 0;
	let costUsd: number | null = null;
	let rateOutputTokens = 0;
	let rateWindowMs = 0;
	let rateSamples = 0;
	for (const bucket of buckets) {
		requests += bucket.requests;
		unpricedRequests += bucket.unpricedRequests;
		inputTokens += bucket.inputTokens;
		outputTokens += bucket.outputTokens;
		cacheReadTokens += bucket.cacheReadTokens;
		cacheWriteTokens += bucket.cacheWriteTokens;
		if (bucket.costUsd !== null) {
			costUsd = roundUsageCost((costUsd ?? 0) + bucket.costUsd);
		}
		rateOutputTokens += bucket.rateOutputTokens;
		rateWindowMs += bucket.rateWindowMs;
		rateSamples += bucket.rateSamples;
	}
	return {
		requests,
		unpricedRequests,
		inputTokens,
		outputTokens,
		cacheReadTokens,
		cacheWriteTokens,
		costUsd,
		rate:
			rateSamples > 0 && rateWindowMs > 0
				? {
						value: Math.round((rateOutputTokens / (rateWindowMs / 1000)) * 10) / 10,
						outputTokens: rateOutputTokens,
						windowMs: rateWindowMs,
						samples: rateSamples,
					}
				: null,
	};
}
