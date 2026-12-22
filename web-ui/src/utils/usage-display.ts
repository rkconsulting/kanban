// Display maths for the spend readout and the usage dialog. Pure, so the wording is testable without
// a runtime.
//
// Two rules the whole readout follows. A figure the provider never priced renders as "—", never a
// confident `$0.00` — the same rule the task cost pill uses. And a trend is only relative: spending
// more is not an error, so the arrow is neutral-coloured and carries a percentage, never a warning
// tone.
import type { RuntimeUsageRate, RuntimeUsageTotals } from "@/runtime/types";
import { formatCostUsd } from "@/utils/format-usage";

/** Below this a weighted rate says more about the sample than about the model. */
export const MIN_RATE_TREND_SAMPLES = 5;
/** …and a handful of tokens has the same problem even with many samples. */
export const MIN_RATE_TREND_OUTPUT_TOKENS = 2000;

export type UsageTrendDirection = "up" | "down" | "flat";

export interface UsageTrend {
	direction: UsageTrendDirection;
	/** Rounded percentage change; 0 on a flat comparison. */
	percent: number;
	label: string;
}

/**
 * Relative change in spend. Null where nothing is comparable: an unpriced side, or a previous period
 * of zero (a percentage against zero is not a number).
 */
export function resolveUsageCostTrend(
	currentUsd: number | null | undefined,
	previousUsd: number | null | undefined,
): UsageTrend | null {
	if (typeof currentUsd !== "number" || typeof previousUsd !== "number" || previousUsd <= 0) {
		return null;
	}
	const percent = Math.round(((currentUsd - previousUsd) / previousUsd) * 100);
	if (percent === 0) {
		return { direction: "flat", percent, label: "0%" };
	}
	return percent > 0
		? { direction: "up", percent, label: `+${percent}%` }
		: { direction: "down", percent, label: `${percent}%` };
}

/**
 * Relative change in generation speed. Unsuppressed only when both sides are worth comparing, so a
 * two-request window never renders as a model regression.
 */
export function resolveUsageRateTrend(
	current: RuntimeUsageRate | null | undefined,
	previous: RuntimeUsageRate | null | undefined,
): UsageTrend | null {
	if (!current || !previous || previous.value <= 0) {
		return null;
	}
	if (current.samples < MIN_RATE_TREND_SAMPLES || previous.samples < MIN_RATE_TREND_SAMPLES) {
		return null;
	}
	if (current.outputTokens < MIN_RATE_TREND_OUTPUT_TOKENS || previous.outputTokens < MIN_RATE_TREND_OUTPUT_TOKENS) {
		return null;
	}
	const percent = Math.round(((current.value - previous.value) / previous.value) * 100);
	if (percent === 0) {
		return { direction: "flat", percent, label: "0%" };
	}
	return percent > 0
		? { direction: "up", percent, label: `+${percent}%` }
		: { direction: "down", percent, label: `${percent}%` };
}

/** Compact spend for a readout: `$1.24`, `<$0.01`, or `—` when nothing in scope was priced. */
export function formatUsageSpend(costUsd: number | null | undefined): string {
	if (typeof costUsd !== "number" || !Number.isFinite(costUsd)) {
		return "—";
	}
	return formatCostUsd(costUsd) ?? "$0.00";
}

/** `38.2 tok/s`, or null when the scope carried no measurable request. */
export function formatUsageRate(rate: RuntimeUsageRate | null | undefined): string | null {
	return rate ? `${rate.value.toFixed(1)} tok/s` : null;
}

/** How much of a scope's spend is unknown, because the provider reported no price. */
export function describeUnpricedRequests(totals: RuntimeUsageTotals): string | null {
	if (totals.unpricedRequests <= 0) {
		return null;
	}
	return totals.unpricedRequests === 1
		? "1 request had no price reported"
		: `${totals.unpricedRequests} requests had no price reported`;
}

export function buildUsageSpendTitle(input: {
	todayUsd: number | null;
	todayPreviousUsd: number | null;
	weekUsd: number | null;
	weekPreviousUsd: number | null;
}): string {
	const today = formatUsageSpend(input.todayUsd);
	const week = formatUsageSpend(input.weekUsd);
	const todayTrend = resolveUsageCostTrend(input.todayUsd, input.todayPreviousUsd);
	const weekTrend = resolveUsageCostTrend(input.weekUsd, input.weekPreviousUsd);
	const lines = [
		`Today: ${today}${todayTrend ? ` (${todayTrend.label} vs yesterday at this time)` : ""}`,
		`This week: ${week}${weekTrend ? ` (${weekTrend.label} vs the same span last week)` : ""}`,
		"Click for the provider/model breakdown, the daily series and generation speed.",
	];
	return lines.join("\n");
}
