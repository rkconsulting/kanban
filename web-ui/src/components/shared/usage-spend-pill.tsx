// Spend, always visible: today and this week, in one chip in the top bar.
//
// It is a `button` and therefore builds its own element through `pillClassName` (the `Pill`
// component is a `span`). The trend arrows are deliberately neutral-coloured: spending more is not an
// error, and a red arrow on a normal working day would be noise rather than information.
import { ArrowDownRight, ArrowUpRight, Minus } from "lucide-react";

import { pillClassName } from "@/components/ui/pill";
import type { RuntimeUsageOverviewResponse } from "@/runtime/types";
import { buildUsageSpendTitle, formatUsageSpend, resolveUsageCostTrend, type UsageTrend } from "@/utils/usage-display";

function TrendArrow({ trend }: { trend: UsageTrend | null }): React.ReactElement | null {
	if (!trend) {
		return null;
	}
	if (trend.direction === "flat") {
		return <Minus size={11} aria-hidden="true" />;
	}
	return trend.direction === "up" ? (
		<ArrowUpRight size={11} aria-hidden="true" />
	) : (
		<ArrowDownRight size={11} aria-hidden="true" />
	);
}

export function UsageSpendPill({
	overview,
	onOpen,
}: {
	overview: RuntimeUsageOverviewResponse | null;
	onOpen: () => void;
}): React.ReactElement {
	const todayUsd = overview?.today.totals.costUsd ?? null;
	const weekUsd = overview?.week.totals.costUsd ?? null;
	const todayTrend = resolveUsageCostTrend(todayUsd, overview?.today.previous?.costUsd ?? null);
	const weekTrend = resolveUsageCostTrend(weekUsd, overview?.week.previous?.costUsd ?? null);
	const title = buildUsageSpendTitle({
		todayUsd,
		todayPreviousUsd: overview?.today.previous?.costUsd ?? null,
		weekUsd,
		weekPreviousUsd: overview?.week.previous?.costUsd ?? null,
	});
	return (
		<button
			type="button"
			onClick={onOpen}
			title={title}
			aria-label="Spend today and this week"
			data-testid="usage-spend-pill"
			className={pillClassName("neutral", {
				className: "shrink-0 cursor-pointer tabular-nums hover:bg-surface-3",
			})}
		>
			<span className="font-mono text-text-primary">{formatUsageSpend(todayUsd)}</span>
			<span className="text-text-tertiary">today</span>
			{todayTrend ? (
				<span className="inline-flex items-center gap-0.5 text-text-secondary" data-testid="usage-today-trend">
					<TrendArrow trend={todayTrend} />
					{todayTrend.label}
				</span>
			) : null}
			<span className="text-text-tertiary" aria-hidden="true">
				·
			</span>
			<span className="font-mono text-text-primary">{formatUsageSpend(weekUsd)}</span>
			<span className="text-text-tertiary">wk</span>
			{weekTrend ? (
				<span className="inline-flex items-center gap-0.5 text-text-secondary" data-testid="usage-week-trend">
					<TrendArrow trend={weekTrend} />
					{weekTrend.label}
				</span>
			) : null}
		</button>
	);
}
