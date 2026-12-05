// Compact readout of how much of the model's context window a Cline session has used.
// Both values arrive on the task session summary: `contextTokens` from SDK usage events
// and `contextWindowTokens` from the resolved catalog entry (or the settings override).
import { cn } from "@/components/ui/cn";
import { formatTokenCount } from "@/utils/format-usage";

export interface ClineContextUsageMeterProps {
	contextTokens: number | null | undefined;
	contextWindowTokens: number | null | undefined;
	className?: string;
}

const WARNING_UTILIZATION = 0.7;
const DANGER_UTILIZATION = 0.9;

// The meter is a caption-sized readout sitting beside the composer's model chip, so it takes the
// chip's control height (`Button size="xs"` is `h-6`) instead of hugging its own text line. With
// equal-height boxes the composer row's `items-end` lands both bottom edges on one line and the two
// 11px runs of text share a centre line; without it the readout drifted below the chip.
const METER_BOX_CLASS = "flex h-6 shrink-0 items-center whitespace-nowrap text-[11px] text-text-tertiary";

function getUtilizationBarClassName(utilization: number): string {
	if (utilization >= DANGER_UTILIZATION) {
		return "bg-status-red";
	}
	if (utilization >= WARNING_UTILIZATION) {
		return "bg-status-orange";
	}
	return "bg-accent";
}

export function ClineContextUsageMeter({
	contextTokens,
	contextWindowTokens,
	className,
}: ClineContextUsageMeterProps): React.ReactElement {
	// Before the first usage event there is no token count yet; start at 0 rather than
	// hiding the meter, which made it appear to pop in after the first response.
	const usedTokens =
		typeof contextTokens === "number" && Number.isFinite(contextTokens) && contextTokens > 0
			? Math.floor(contextTokens)
			: 0;
	const windowTokens =
		typeof contextWindowTokens === "number" && Number.isFinite(contextWindowTokens) && contextWindowTokens > 0
			? Math.floor(contextWindowTokens)
			: null;

	if (windowTokens === null) {
		return <span className={cn(METER_BOX_CLASS, className)}>{formatTokenCount(usedTokens)} tokens</span>;
	}

	const rawUtilization = usedTokens / windowTokens;
	const utilization = Math.min(1, Math.max(0, rawUtilization));
	const percent = Math.round(utilization * 100);
	const isOverCapacity = rawUtilization >= 1;

	return (
		<div
			className={cn(METER_BOX_CLASS, "gap-1.5", className)}
			title={`${usedTokens.toLocaleString()} of ${windowTokens.toLocaleString()} context tokens used (${percent}%)`}
		>
			<div
				role="progressbar"
				aria-label="Context window usage"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={percent}
				className="h-1.5 w-10 shrink-0 overflow-hidden rounded-full bg-surface-4"
			>
				<div
					className={cn(
						"h-full rounded-full transition-[width] duration-300",
						getUtilizationBarClassName(utilization),
					)}
					style={{ width: `${Math.max(utilization * 100, utilization > 0 ? 6 : 0)}%` }}
				/>
			</div>
			<span className={cn("tabular-nums", isOverCapacity && "text-status-red")}>
				{formatTokenCount(usedTokens)}/{formatTokenCount(windowTokens)}
			</span>
		</div>
	);
}
