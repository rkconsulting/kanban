// How fast the model generated the last request's output, in tokens per second.
//
// The value is measured by the runtime (`cline-generation-rate.ts`) over that one request's streamed
// span, so it describes the model, not the turn: tool calls and waiting for the first token are not
// part of the window. Nothing is rendered when there is no sample — a PTY agent reports no usage at
// all, and a sample too small to trust is dropped rather than shown as a wild number.
import { CLINE_METER_BOX_CLASS } from "@/components/detail-panels/cline-meter-box";
import { cn } from "@/components/ui/cn";
import type { RuntimeTaskOutputRate } from "@/runtime/types";

export interface ClineOutputRateMeterProps {
	outputRate: RuntimeTaskOutputRate | null | undefined;
	className?: string;
}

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

export function ClineOutputRateMeter({ outputRate, className }: ClineOutputRateMeterProps): React.ReactElement | null {
	if (!outputRate || !Number.isFinite(outputRate.value) || outputRate.value <= 0) {
		return null;
	}
	const measuredAt = new Date(outputRate.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
	return (
		<span
			className={cn(CLINE_METER_BOX_CLASS, "gap-1 tabular-nums", className)}
			title={`${outputRate.outputTokens} output tokens over ${formatWindowSeconds(outputRate.windowMs)}s in the last completed request (${measuredAt}). Counts reasoning and tool-call tokens.`}
		>
			{formatOutputRate(outputRate.value)} tok/s
		</span>
	);
}
