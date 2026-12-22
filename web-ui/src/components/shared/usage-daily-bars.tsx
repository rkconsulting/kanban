// The daily spend series, drawn as bars with no chart dependency.
//
// A day without spend keeps a 2 px stub instead of disappearing: a gap in a bar chart reads as missing
// data, while a stub reads as "nothing spent", which is the truth. Bars scale against the largest day
// in the window, so the shape is always visible even when every day is a few cents.
import type { RuntimeUsageDay } from "@/runtime/types";
import { formatUsageSpend } from "@/utils/usage-display";

const BAR_AREA_PX = 64;

function resolveBarHeight(costUsd: number | null, maxCostUsd: number): number {
	if (costUsd === null || costUsd <= 0 || maxCostUsd <= 0) {
		return 2;
	}
	return Math.max(2, Math.round((costUsd / maxCostUsd) * BAR_AREA_PX));
}

function buildBarTitle(day: RuntimeUsageDay): string {
	const cost = formatUsageSpend(day.costUsd);
	const requests = day.requests === 1 ? "1 request" : `${day.requests} requests`;
	const unpriced = day.unpricedRequests > 0 ? `, ${day.unpricedRequests} unpriced` : "";
	const rate = day.rateValue === null ? "" : `, ${day.rateValue.toFixed(1)} tok/s`;
	return `${day.date}: ${cost} · ${requests}${unpriced}${rate}`;
}

export function UsageDailyBars({ series }: { series: readonly RuntimeUsageDay[] }): React.ReactElement {
	const maxCostUsd = series.reduce((max, day) => Math.max(max, day.costUsd ?? 0), 0);
	return (
		<div data-testid="usage-daily-bars">
			<div className="flex items-end gap-0.5 border-border border-b pb-1" style={{ height: BAR_AREA_PX }}>
				{series.map((day) => (
					<div
						key={day.date}
						title={buildBarTitle(day)}
						data-testid="usage-daily-bar"
						className={
							(day.costUsd ?? 0) > 0 ? "flex-1 rounded-t-sm bg-accent/70" : "flex-1 rounded-t-sm bg-surface-4"
						}
						style={{ height: resolveBarHeight(day.costUsd, maxCostUsd) }}
					/>
				))}
			</div>
			<div className="mt-1 flex justify-between text-[11px] text-text-tertiary">
				<span>{series[0]?.date ?? ""}</span>
				<span>{series.length > 1 ? (series[series.length - 1]?.date ?? "") : ""}</span>
			</div>
		</div>
	);
}
