// Compact readout of how much of the model's context window a Cline session has used.
// Both values arrive on the task session summary: `contextTokens` from SDK usage events
// and `contextWindowTokens` from the resolved catalog entry (or the settings override).
import { cn } from "@/components/ui/cn";

export interface ClineContextUsageMeterProps {
	contextTokens: number | null | undefined;
	contextWindowTokens: number | null | undefined;
	className?: string;
}

const WARNING_UTILIZATION = 0.7;
const DANGER_UTILIZATION = 0.9;

export function formatTokenCount(tokens: number): string {
	if (tokens >= 1_000_000) {
		return `${Math.round(tokens / 100_000) / 10}M`;
	}
	if (tokens >= 1000) {
		return `${Math.round(tokens / 100) / 10}k`;
	}
	return String(tokens);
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
	className,
}: ClineContextUsageMeterProps): React.ReactElement | null {
	if (typeof contextTokens !== "number" || !Number.isFinite(contextTokens) || contextTokens < 0) {
		return null;
	}
	const usedTokens = Math.floor(contextTokens);
	const windowTokens =
		typeof contextWindowTokens === "number" && Number.isFinite(contextWindowTokens) && contextWindowTokens > 0
			? Math.floor(contextWindowTokens)
			: null;

	if (windowTokens === null) {
		return (
			<div className={cn("flex items-center gap-1.5 text-xs text-text-tertiary", className)}>
				<span>Context: {formatTokenCount(usedTokens)} tokens</span>
			</div>
		);
	}

	const rawUtilization = usedTokens / windowTokens;
	const utilization = Math.min(1, Math.max(0, rawUtilization));
	const percentLabel = `${Math.round(utilization * 100)}%`;
	const isOverCapacity = rawUtilization >= 1;

	return (
		<div
			className={cn("flex items-center gap-2 text-xs text-text-tertiary", className)}
			title={`${usedTokens.toLocaleString()} of ${windowTokens.toLocaleString()} context tokens used`}
		>
			<div
				role="progressbar"
				aria-label="Context window usage"
				aria-valuemin={0}
				aria-valuemax={100}
				aria-valuenow={Math.round(utilization * 100)}
				className="h-1.5 w-16 shrink-0 overflow-hidden rounded-full bg-surface-4"
			>
				<div
					className={cn(
						"h-full rounded-full transition-[width] duration-300",
						getUtilizationBarClassName(utilization),
					)}
					style={{ width: `${Math.max(utilization * 100, utilization > 0 ? 4 : 0)}%` }}
				/>
			</div>
			<span className={cn("tabular-nums", isOverCapacity && "text-status-red")}>
				{formatTokenCount(usedTokens)} / {formatTokenCount(windowTokens)} ({percentLabel})
			</span>
		</div>
	);
}
