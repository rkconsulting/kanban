// Compact readout of how much of the model's context window a Cline session has used.
// Both values arrive on the task session summary: `contextTokens` from SDK usage events
// and `contextWindowTokens` from the resolved catalog entry (or the settings override).
import { CLINE_METER_BOX_CLASS } from "@/components/detail-panels/cline-meter-box";
import { cn } from "@/components/ui/cn";
import { formatTokenCount } from "@/utils/format-usage";

export interface ClineContextUsageMeterProps {
	contextTokens: number | null | undefined;
	contextWindowTokens: number | null | undefined;
	/**
	 * The prompt budget the provider will actually accept — the model's window minus the output it
	 * reserves per request. Preferred over `contextWindowTokens` as the denominator: the provider
	 * charges both against one window, so dividing by the raw window understated a 916 k prompt as
	 * "92 % of 1 M" while the next request could no longer fit.
	 */
	contextBudgetTokens?: number | null;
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

function readPositiveTokenCount(value: number | null | undefined): number | null {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
		return null;
	}
	return Math.floor(value);
}

export interface ContextUtilization {
	usedTokens: number;
	/** The denominator in use: the prompt budget when known, else the raw window (or null). */
	budgetTokens: number | null;
	/** `usedTokens / budgetTokens`, clamped to 0…1. Zero when the budget is unknown. */
	utilization: number;
	/** The measured prompt is at/over the budget, or the provider rejected one. */
	isOverCapacity: boolean;
}

/**
 * The one place that decides how full the context meter is, so the readout and the "Compact now"
 * affordance beside it can never disagree about whether the conversation is under pressure.
 */
export function resolveContextUtilization(input: {
	contextTokens: number | null | undefined;
	contextWindowTokens: number | null | undefined;
	contextBudgetTokens?: number | null;
	contextLimitHit?: { limit: number; at: number } | null;
}): ContextUtilization {
	const usedTokens =
		typeof input.contextTokens === "number" && Number.isFinite(input.contextTokens) && input.contextTokens > 0
			? Math.floor(input.contextTokens)
			: 0;
	const budgetTokens =
		readPositiveTokenCount(input.contextBudgetTokens) ?? readPositiveTokenCount(input.contextWindowTokens);
	const rawUtilization = budgetTokens === null || budgetTokens <= 0 ? 0 : usedTokens / budgetTokens;
	return {
		usedTokens,
		budgetTokens,
		utilization: Math.min(1, Math.max(0, rawUtilization)),
		isOverCapacity: rawUtilization >= 1 || (input.contextLimitHit ?? null) !== null,
	};
}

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
	contextBudgetTokens,
	contextTokensAt,
	contextLimitHit,
	className,
}: ClineContextUsageMeterProps): React.ReactElement {
	// Before the first usage event there is no token count yet; start at 0 rather than
	// hiding the meter, which made it appear to pop in after the first response.
	const { usedTokens, budgetTokens, utilization, isOverCapacity } = resolveContextUtilization({
		contextTokens,
		contextWindowTokens,
		contextBudgetTokens,
		contextLimitHit,
	});
	const limitHit = contextLimitHit ?? null;
	const measuredNote = typeof contextTokensAt === "number" ? " — as of the last completed request" : "";
	const rejectionNote = limitHit
		? `; the last request was rejected for exceeding the model limit (${formatTokenCount(limitHit.limit)} tokens)`
		: "";

	if (budgetTokens === null) {
		return (
			<span
				className={cn(CLINE_METER_BOX_CLASS, limitHit && "text-status-red", className)}
				title={limitHit ? `Context usage unknown${measuredNote}${rejectionNote}` : undefined}
			>
				{formatTokenCount(usedTokens)} tokens
			</span>
		);
	}

	const percent = Math.round(utilization * 100);
	// A provider rejection is a fact about a request the meter cannot measure, so it wins over the
	// last measured ratio: the bar must read as "over the limit", not as comfortable headroom.
	const barUtilization = limitHit !== null ? Math.max(utilization, DANGER_UTILIZATION) : utilization;
	const denominatorNote =
		typeof contextBudgetTokens === "number" && contextWindowTokens !== budgetTokens
			? ` (prompt budget: the model window minus the output it reserves per request)`
			: "";

	return (
		<div
			className={cn(CLINE_METER_BOX_CLASS, "gap-1.5", className)}
			title={`${usedTokens.toLocaleString()} of ${budgetTokens.toLocaleString()} context tokens used (${percent}%)${denominatorNote}${measuredNote}${rejectionNote}`}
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
				{formatTokenCount(usedTokens)}/{formatTokenCount(budgetTokens)}
			</span>
		</div>
	);
}
