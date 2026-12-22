// The provider × model table: what each pair cost, how much it generated, and (only when the
// comparison is worth making) whether it is slower than the equally long window before.
//
// `kind` separates the agent's own inference from Kanban's auxiliary calls. Both are real spend, so
// both appear — but reading "jev-latest" as a model the agent ran would be wrong.
import type { RuntimeUsageGroup } from "@/runtime/types";
import { formatTokenCount } from "@/utils/format-usage";
import {
	describeUnpricedRequests,
	formatUsageRate,
	formatUsageSpend,
	resolveUsageRateTrend,
} from "@/utils/usage-display";

function describeGroupProvider(group: RuntimeUsageGroup): string {
	return group.kind === "auxiliary" ? `${group.providerId} · Kanban` : group.providerId;
}

export function UsageBreakdownTable({
	groups,
	emptyMessage,
}: {
	groups: readonly RuntimeUsageGroup[];
	emptyMessage: string;
}): React.ReactElement {
	if (groups.length === 0) {
		return <p className="text-[13px] text-text-tertiary">{emptyMessage}</p>;
	}
	return (
		<table className="w-full border-collapse text-[12px] tabular-nums" data-testid="usage-breakdown-table">
			<thead>
				<tr className="text-left text-text-tertiary">
					<th className="py-1 pr-2 font-medium">Provider / model</th>
					<th className="py-1 pr-2 text-right font-medium">Reqs</th>
					<th className="py-1 pr-2 text-right font-medium">In / out</th>
					<th className="py-1 pr-2 text-right font-medium">Cost</th>
					<th className="py-1 text-right font-medium">Speed</th>
				</tr>
			</thead>
			<tbody>
				{groups.map((group) => {
					const rate = formatUsageRate(group.totals.rate);
					const rateTrend = resolveUsageRateTrend(group.totals.rate, group.previous?.rate);
					const unpriced = describeUnpricedRequests(group.totals);
					return (
						<tr key={`${group.kind}|${group.providerId}|${group.modelId}`} className="border-border border-t">
							<td className="py-1 pr-2">
								<div className="truncate font-mono text-text-primary" title={group.modelId}>
									{group.modelId}
								</div>
								<div className="truncate text-[11px] text-text-tertiary">{describeGroupProvider(group)}</div>
								{unpriced ? <div className="text-[11px] text-status-orange">{unpriced}</div> : null}
							</td>
							<td className="py-1 pr-2 text-right text-text-secondary">{group.totals.requests}</td>
							<td className="py-1 pr-2 text-right text-text-secondary">
								{formatTokenCount(group.totals.inputTokens)} / {formatTokenCount(group.totals.outputTokens)}
							</td>
							<td className="py-1 pr-2 text-right font-mono text-text-primary">
								{formatUsageSpend(group.totals.costUsd)}
							</td>
							<td className="py-1 text-right text-text-secondary">
								{rate ?? "—"}
								{rateTrend ? (
									<span
										className="ml-1 text-text-tertiary"
										title={`vs the equally long window before: ${rateTrend.label}`}
									>
										{rateTrend.label}
									</span>
								) : null}
							</td>
						</tr>
					);
				})}
			</tbody>
		</table>
	);
}
