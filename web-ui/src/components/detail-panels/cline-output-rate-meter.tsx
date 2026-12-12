// How fast the model generated the last request's output, in tokens per second — plus, in
// parentheses, the task's average so far.
//
// Both values are measured by the runtime (`cline-generation-rate.ts`): the first over that one
// request's streamed span (tool calls and waiting for the first token are not part of the window),
// the second as the running total of every request it could measure, weighted by generation time.
// Nothing is rendered when there is no sample — a PTY agent reports no usage at all, and a sample
// too small to trust is dropped rather than shown as a wild number. The average is only shown once
// it covers more than one request: restating the live figure as "(avg 38.2)" would be noise.
import { CLINE_METER_BOX_CLASS } from "@/components/detail-panels/cline-meter-box";
import { cn } from "@/components/ui/cn";
import type { RuntimeTaskOutputRate, RuntimeTaskOutputRateAverage } from "@/runtime/types";

export interface ClineOutputRateMeterProps {
	outputRate: RuntimeTaskOutputRate | null | undefined;
	taskAverage: RuntimeTaskOutputRateAverage | null | undefined;
	className?: string;
}

/** One request is not an average — below this the parenthetical would just echo the live figure. */
export const MIN_AVERAGE_SAMPLES = 2;

/** One decimal below 100 so small-model differences stay visible, whole numbers above it. */
export function formatOutputRate(value: number): string {
	if (!Number.isFinite(value) || value <= 0) {
		return "0";
	}
	return value >= 100 ? String(Math.round(value)) : value.toFixed(1);
}

function formatWindowSeconds(windowMs: number): string {
	const seconds = windowMs / 1000;
	return seconds >= 100 ? String(Math.round(seconds)) : seconds.toFixed(1);
}

function isShowableAverage(
	average: RuntimeTaskOutputRateAverage | null | undefined,
): average is RuntimeTaskOutputRateAverage {
	if (!average) {
		return false;
	}
	return Number.isFinite(average.value) && average.value > 0 && average.samples >= MIN_AVERAGE_SAMPLES;
}

export function ClineOutputRateMeter({
	outputRate,
	taskAverage,
	className,
}: ClineOutputRateMeterProps): React.ReactElement | null {
	if (!outputRate || !Number.isFinite(outputRate.value) || outputRate.value <= 0) {
		return null;
	}
	const measuredAt = new Date(outputRate.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	const lastSample = `${outputRate.outputTokens} output tokens over ${formatWindowSeconds(outputRate.windowMs)}s in the last completed request (${measuredAt})`;
	const average = isShowableAverage(taskAverage) ? taskAverage : null;
	// The average explains how it was derived, because "avg" over mixed request sizes is only
	// meaningful when the reader knows each request was weighted by its own generation time.
	const averageNote = average
		? ` Task average: ${formatOutputRate(average.value)} tok/s over ${average.samples} requests — ${average.outputTokens} tokens in ${formatWindowSeconds(average.windowMs)}s, weighted by generation time.`
		: "";
	return (
		<span
			className={cn(CLINE_METER_BOX_CLASS, "gap-1 tabular-nums", className)}
			title={`${lastSample}.${averageNote} Counts reasoning and tool-call tokens.`}
		>
			{formatOutputRate(outputRate.value)} tok/s
			{average ? <span className="text-text-tertiary/80">{` (avg ${formatOutputRate(average.value)})`}</span> : null}
		</span>
	);
}
