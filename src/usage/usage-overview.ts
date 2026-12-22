// Assembles the usage overview from the stored ledger. Pure: same inputs, same response.
//
// The response is deliberately one shape for every surface — the top-bar pill reads `today`/`week`,
// the dialog reads the series and the breakdowns. Two formulas would drift apart, which is exactly
// what happened to the task cost readout before it was unified.
import type {
	RuntimeUsageGroup,
	RuntimeUsageOverviewResponse,
	RuntimeUsagePeriod,
	RuntimeUsageProject,
	RuntimeUsageRange,
	RuntimeUsageTotals,
} from "../core/api-contract";
import { mergeUsageBuckets, sumUsageTotals, type UsageBucket } from "./usage-buckets";
import type { UsageMonthFile } from "./usage-store";
import {
	addLocalDays,
	listDayKeys,
	resolveHourStart,
	resolvePreviousRangeWindow,
	resolveRangeWindow,
	resolveTodayComparison,
	resolveWeekComparison,
	type UsageWindow,
} from "./usage-trends";

/**
 * Every bucket whose hour starts before the window ends.
 *
 * The boundary hour is included on both sides, which is what keeps the in-progress hour visible — a
 * spend readout that hides the last hour would be a wrong number, not a cautious one. The comparison
 * is therefore hour-granular: "yesterday so far" may include up to 59 minutes more of its boundary
 * hour than today does, which is finer than the trend arrow needs.
 */
export function collectBucketsInWindow(months: readonly UsageMonthFile[], window: UsageWindow): UsageBucket[] {
	const buckets: UsageBucket[] = [];
	for (const month of months) {
		for (const [dayKey, day] of Object.entries(month.days)) {
			for (const [hourKey, hourBuckets] of Object.entries(day.hours)) {
				const hour = Number.parseInt(hourKey, 10);
				if (!Number.isFinite(hour)) {
					continue;
				}
				const hourStart = resolveHourStart(dayKey, hour);
				if (!(hourStart >= window.from && hourStart < window.to)) {
					continue;
				}
				for (const bucket of Object.values(hourBuckets)) {
					buckets.push(bucket);
				}
			}
		}
	}
	return buckets;
}

function groupBuckets(buckets: readonly UsageBucket[], keyOf: (bucket: UsageBucket) => string) {
	const grouped = new Map<string, UsageBucket>();
	for (const bucket of buckets) {
		const key = keyOf(bucket);
		const existing = grouped.get(key);
		grouped.set(key, existing ? mergeUsageBuckets(existing, bucket) : { ...bucket });
	}
	return grouped;
}

function toGroupRow(
	bucket: UsageBucket,
	previousTotals: Map<string, RuntimeUsageTotals>,
	key: string,
	modelId: string | null,
): RuntimeUsageGroup {
	return {
		kind: bucket.kind,
		providerId: bucket.providerId,
		modelId: modelId ?? bucket.modelId,
		totals: sumUsageTotals([bucket]),
		previous: previousTotals.get(key) ?? null,
	};
}

export interface BuildUsageOverviewInput {
	now: number;
	range: RuntimeUsageRange;
	/** Every month file that may hold a bucket in range (the recorder supplies loaded + pending). */
	months: readonly UsageMonthFile[];
	historyStart: number | null;
	storePath: string;
}

export function buildUsageOverview(input: BuildUsageOverviewInput): RuntimeUsageOverviewResponse {
	const { now, range, months } = input;
	const today = resolveTodayComparison(now);
	const week = resolveWeekComparison(now);
	const rangeUrl = resolveRangeWindow(now, range);
	const previousRange = resolvePreviousRangeWindow(now, range);

	const period = (window: UsageWindow, previous: UsageWindow): RuntimeUsagePeriod => ({
		totals: sumUsageTotals(collectBucketsInWindow(months, window)),
		previous: sumUsageTotals(collectBucketsInWindow(months, previous)),
	});

	const rangeBuckets = collectBucketsInWindow(months, rangeUrl);
	const previousBuckets = collectBucketsInWindow(months, previousRange);

	const byProviderNow = groupBuckets(rangeBuckets, (bucket) => `${bucket.kind}|${bucket.providerId}`);
	const byModelNow = groupBuckets(rangeBuckets, (bucket) => `${bucket.kind}|${bucket.providerId}|${bucket.modelId}`);
	const byProjectNow = groupBuckets(rangeBuckets, (bucket) => bucket.workspacePath ?? "");

	const previousByProvider = new Map(
		Array.from(groupBuckets(previousBuckets, (bucket) => `${bucket.kind}|${bucket.providerId}`)).map(
			([key, bucket]) => [key, sumUsageTotals([bucket])],
		),
	);
	const previousByModel = new Map(
		Array.from(
			groupBuckets(previousBuckets, (bucket) => `${bucket.kind}|${bucket.providerId}|${bucket.modelId}`),
		).map(([key, bucket]) => [key, sumUsageTotals([bucket])]),
	);

	const byProvider = Array.from(byProviderNow.entries())
		.map(([key, bucket]) => toGroupRow(bucket, previousByProvider, key, ""))
		.sort((a, b) => (b.totals.costUsd ?? 0) - (a.totals.costUsd ?? 0) || b.totals.requests - a.totals.requests);
	const byModel = Array.from(byModelNow.entries())
		.map(([key, bucket]) => toGroupRow(bucket, previousByModel, key, null))
		.sort((a, b) => (b.totals.costUsd ?? 0) - (a.totals.costUsd ?? 0) || b.totals.requests - a.totals.requests);

	const byProject: RuntimeUsageProject[] = Array.from(byProjectNow.entries())
		.map(([projectPath, bucket]) => ({ projectPath, totals: sumUsageTotals([bucket]) }))
		.sort((a, b) => (b.totals.costUsd ?? 0) - (a.totals.costUsd ?? 0) || b.totals.requests - a.totals.requests);

	// One pass per day: the series must show days without spend too, or a gap reads as a bar chart
	// that is simply missing.
	const series = listDayKeys(rangeUrl.from, now).map((date) => {
		const dayStart = resolveHourStart(date, 0);
		// `addLocalDays`, not `+ 24h`: a DST day is 23 or 25 hours long.
		const dayEnd = Math.min(addLocalDays(dayStart, 1), now + 1);
		const totals = sumUsageTotals(collectBucketsInWindow(months, { from: dayStart, to: dayEnd }));
		return {
			date,
			requests: totals.requests,
			outputTokens: totals.outputTokens,
			costUsd: totals.costUsd,
			unpricedRequests: totals.unpricedRequests,
			rateValue: totals.rate?.value ?? null,
		};
	});

	return {
		generatedAt: now,
		range,
		historyStart: input.historyStart,
		storePath: input.storePath,
		today: period(today.current, today.previous),
		week: period(week.current, week.previous),
		series,
		byProvider,
		byModel,
		byProject,
	};
}
