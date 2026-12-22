// The spend surface behind the top-bar pill: today and this week, the daily series, and what each
// provider/model pair cost and how fast it generated.
//
// Cost is always visible (the headline, the bars, the table). Generation speed sits beside it because
// the honest use for it is "something feels slower, let me look" — not a number to watch. Both come
// from one query, so nothing is fetched twice.
import { Wallet } from "lucide-react";

import { UsageBreakdownTable } from "@/components/shared/usage-breakdown-table";
import { UsageDailyBars } from "@/components/shared/usage-daily-bars";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogBody, DialogHeader } from "@/components/ui/dialog";
import type { RuntimeUsageOverviewResponse, RuntimeUsagePeriod, RuntimeUsageRange } from "@/runtime/types";
import { setUsageSpendPillEnabled, useUsageSpendPillEnabled } from "@/stores/usage-pill-store";
import { formatTokenCount } from "@/utils/format-usage";
import {
	describeUnpricedRequests,
	formatUsageRate,
	formatUsageSpend,
	resolveUsageCostTrend,
} from "@/utils/usage-display";

const RANGE_OPTIONS: ReadonlyArray<{ value: RuntimeUsageRange; label: string }> = [
	{ value: "week", label: "7 days" },
	{ value: "month", label: "30 days" },
	{ value: "quarter", label: "90 days" },
];

function UsagePeriodCard({
	label,
	comparison,
	period,
}: {
	label: string;
	/** What the previous figure is, so the arrow cannot be misread. */
	comparison: string;
	period: RuntimeUsagePeriod | null;
}): React.ReactElement {
	const totals = period?.totals ?? null;
	const trend = resolveUsageCostTrend(totals?.costUsd ?? null, period?.previous?.costUsd ?? null);
	const unpriced = totals ? describeUnpricedRequests(totals) : null;
	const rate = formatUsageRate(totals?.rate);
	return (
		<div className="flex-1 rounded-md border border-border bg-surface-2 px-3 py-2" data-testid="usage-period-card">
			<div className="text-[11px] uppercase tracking-wide text-text-tertiary">{label}</div>
			<div className="mt-0.5 font-mono text-xl text-text-primary tabular-nums">
				{formatUsageSpend(totals?.costUsd ?? null)}
				{trend ? (
					<span className="ml-2 align-middle text-[12px] text-text-secondary" title={comparison}>
						{trend.label}
					</span>
				) : null}
			</div>
			<div className="mt-0.5 text-[11px] text-text-tertiary">
				{totals ? `${totals.requests} requests · ${formatTokenCount(totals.outputTokens)} out` : "no data yet"}
				{rate ? ` · ${rate}` : ""}
			</div>
			{unpriced ? <div className="text-[11px] text-status-orange">{unpriced}</div> : null}
		</div>
	);
}

export function UsageDialog({
	open,
	onOpenChange,
	overview,
	isLoading,
	isError,
	range,
	onRangeChange,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	overview: RuntimeUsageOverviewResponse | null;
	isLoading: boolean;
	isError: boolean;
	range: RuntimeUsageRange;
	onRangeChange: (range: RuntimeUsageRange) => void;
}): React.ReactElement {
	const spendPillEnabled = useUsageSpendPillEnabled();
	const historyStart = overview?.historyStart ? new Date(overview.historyStart).toLocaleDateString() : null;
	return (
		<Dialog open={open} onOpenChange={onOpenChange} contentClassName="!max-w-2xl">
			<DialogHeader title="Usage" icon={<Wallet size={16} />} />
			<DialogBody className="flex flex-col gap-4">
				{isError ? (
					<p className="m-0 text-[13px] text-status-red">
						The runtime did not answer. The last figures are kept until it does.
					</p>
				) : null}
				<div className="flex gap-2">
					<UsagePeriodCard
						label="Today"
						comparison="vs yesterday up to the same clock time"
						period={overview?.today ?? null}
					/>
					<UsagePeriodCard
						label="This week"
						comparison="vs the same span last week"
						period={overview?.week ?? null}
					/>
				</div>

				<div className="flex flex-col gap-2">
					<div className="flex items-center justify-between">
						<h3 className="m-0 text-[13px] font-semibold text-text-primary">Daily spend</h3>
						<div className="flex gap-1">
							{RANGE_OPTIONS.map((option) => (
								<Button
									key={option.value}
									size="xs"
									variant={range === option.value ? "subtle" : "ghost"}
									onClick={() => onRangeChange(option.value)}
								>
									{option.label}
								</Button>
							))}
						</div>
					</div>
					{overview && overview.series.length > 0 ? (
						<UsageDailyBars series={overview.series} />
					) : (
						<p className="m-0 text-[13px] text-text-tertiary">
							{isLoading ? "Loading…" : "No spend recorded yet. The ledger starts with the next model request."}
						</p>
					)}
				</div>

				<div className="flex flex-col gap-2">
					<h3 className="m-0 text-[13px] font-semibold text-text-primary">By provider and model</h3>
					<UsageBreakdownTable
						groups={overview?.byModel ?? []}
						emptyMessage="No model requests in this range yet."
					/>
					{overview && overview.byProvider.length > 0 ? (
						<p className="m-0 text-[11px] text-text-tertiary">
							Providers:{" "}
							{overview.byProvider
								.map((provider) => `${provider.providerId} ${formatUsageSpend(provider.totals.costUsd)}`)
								.join(" · ")}
						</p>
					) : null}
				</div>

				<div className="flex flex-col gap-2">
					<h3 className="m-0 text-[13px] font-semibold text-text-primary">By project</h3>
					{overview && overview.byProject.length > 0 ? (
						<ul className="m-0 flex list-none flex-col gap-1 p-0 text-[12px] tabular-nums">
							{overview.byProject.map((project) => (
								<li key={project.projectPath} className="flex items-center justify-between gap-2">
									<span className="truncate font-mono text-text-secondary" title={project.projectPath}>
										{project.projectPath === "" ? "(no project)" : project.projectPath}
									</span>
									<span className="shrink-0 text-text-primary">
										{formatUsageSpend(project.totals.costUsd)} · {project.totals.requests} reqs
									</span>
								</li>
							))}
						</ul>
					) : (
						<p className="m-0 text-[13px] text-text-tertiary">No project spend in this range yet.</p>
					)}
				</div>

				<div className="flex flex-col gap-2 border-border border-t pt-3">
					<Checkbox
						checked={spendPillEnabled}
						onCheckedChange={(checked) => setUsageSpendPillEnabled(checked === true)}
						label="Show spend in the top bar"
						description="Today's and this week's total, with a comparison arrow. This switch is browser-local."
					/>
					<p className="m-0 text-[11px] text-text-tertiary">
						Ledger: <span className="font-mono">{overview?.storePath ?? "~/.cline/kanban/usage"}</span>
						{historyStart ? ` · history begins ${historyStart}` : " · no history yet"}
						{" · "}
						Machine-wide: every project this install runs counts here.
					</p>
				</div>
			</DialogBody>
		</Dialog>
	);
}
