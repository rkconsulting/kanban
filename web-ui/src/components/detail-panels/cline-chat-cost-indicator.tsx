// Compact running-cost readout for a Cline session, sitting beside the composer actions.
// `usage.totalCostUsd` comes from the SDK's cumulative usage totals and stays null for providers
// that do not report a cost, in which case the readout is hidden entirely rather than showing a
// misleading `$0.00`.
import type { ReactElement } from "react";

import { cn } from "@/components/ui/cn";
import type { RuntimeTaskSessionUsage } from "@/runtime/types";
import { formatCostUsd, formatCostUsdDetailed } from "@/utils/format-usage";

export interface ClineChatCostIndicatorProps {
	usage: RuntimeTaskSessionUsage | null | undefined;
	className?: string;
}

function buildCostTooltip(usage: RuntimeTaskSessionUsage): string {
	const lines = [
		`Session cost: ${formatCostUsdDetailed(usage.totalCostUsd)}`,
		`Input: ${usage.inputTokens.toLocaleString()} tokens`,
		`Output: ${usage.outputTokens.toLocaleString()} tokens`,
	];
	if (usage.cacheReadTokens > 0) {
		lines.push(`Cache read: ${usage.cacheReadTokens.toLocaleString()} tokens`);
	}
	if (usage.cacheWriteTokens > 0) {
		lines.push(`Cache write: ${usage.cacheWriteTokens.toLocaleString()} tokens`);
	}
	return lines.join("\n");
}

export function ClineChatCostIndicator({ usage, className }: ClineChatCostIndicatorProps): ReactElement | null {
	const costLabel = formatCostUsd(usage?.totalCostUsd);
	if (!usage || costLabel === null) {
		return null;
	}

	return (
		<span
			className={cn("shrink-0 whitespace-nowrap text-[11px] tabular-nums text-text-tertiary", className)}
			title={buildCostTooltip(usage)}
		>
			{costLabel}
		</span>
	);
}
