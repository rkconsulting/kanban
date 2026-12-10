// Compact readout of how much of the model's context window a Cline session has used.
// Both values arrive on the task session summary: `contextTokens` from SDK usage events
// and `contextWindowTokens` from the resolved catalog entry (or the settings override).
import { cn } from "@/components/ui/cn";
import { formatTokenCount } from "@/utils/format-usage";

export interface ClineContextUsageMeterProps {
	contextTokens: number | null | undefined;
	contextWindowTokens: number | null | undefined;
	/**
	 * When `contextTokens` was measured. The figure is the last request that *completed*, so it lags
	 * by exactly the turn that failed — the UI says so rather than implying it is current.
	 */
	contextTokensAt?: number | null;
	/**
	 * The ceiling the provider named when it rejected a request for context size. The rejected
	 * request reports no usage, so this is the only honest "over the limit" signal there is.
	 */
	contextLimitHit?: { limit: number; at: number } | null;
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
	contextTokensAt,
	contextLimitHit,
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
	const limitHit = contextLimitHit ?? null;
	const measuredNote = typeof contextTokensAt === "number" ? " — as of the last completed request" : "";
	const rejectionNote = limitHit
		? `; the last request was rejected for exceeding the model limit (${formatTokenCount(limitHit.limit)} tokens)`
		: "";

	if (windowTokens === null) {
		return (
			<span
				className={cn(METER_BOX_CLASS, limitHit && "text-status-red", className)}
				title={limitHit ? `Context usage unknown${measuredNote}${rejectionNote}` : undefined}
			>
				{formatTokenCount(usedTokens)} tokens
			</span>
		);
	}

	const rawUtilization = usedTokens / windowTokens;
	const utilization = Math.min(1, Math.max(0, rawUtilization));
	const percent = Math.round(utilization * 100);
	// A provider rejection is a fact about a request the meter cannot measure, so it wins over the
	// last measured ratio: the bar must read as "over the limit", not as comfortable headroom.
	const isOverCapacity = rawUtilization >= 1 || limitHit !== null;
	const barUtilization = limitHit !== null ? Math.max(utilization, DANGER_UTILIZATION) : utilization;

	return (
		<div
			className={cn(METER_BOX_CLASS, "gap-1.5", className)}
			title={`${usedTokens.toLocaleString()} of ${windowTokens.toLocaleString()} context tokens used (${percent}%)${measuredNote}${rejectionNote}`}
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
						limitHit !== null ? "bg-status-red" : getUtilizationBarClassName(utilization),
					)}
					style={{ width: `${Math.max(barUtilization * 100, utilization > 0 ? 6 : 0)}%` }}
				/>
			</div>
			<span className={cn("tabular-nums", isOverCapacity && "text-status-red")}>
				{formatTokenCount(usedTokens)}/{formatTokenCount(windowTokens)}
			</span>
		</div>
	);
}
