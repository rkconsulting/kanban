// Measures how fast the model generated output, from the stream the runtime already sees.
//
// The SDK's `usage` agent event carries token counts but **no duration** (`AgentUsageEvent` has
// only token/cost fields), so a rate cannot be asked for — it has to be measured here. The window
// is the request's own streamed span: first chunk to last chunk. That is the closest thing to a
// decode rate this process can observe, and it deliberately excludes the wait before the first
// token, which is a different number (latency, not throughput).
//
// Every helper is pure and O(1). The adapter stamps one timestamp per streamed chunk and resolves
// the rate once per `usage` event, so nothing on this path scales with prompt length or card count.
import type { RuntimeTaskOutputRate } from "../core/api-contract";

/**
 * Below this window a handful of tokens reads as a wild number (4 tokens in 20 ms is "200 tok/s"),
 * so it is not reported at all. The previous reading is kept instead of blanking the readout —
 * the same rule the usage accumulator follows for a missing figure.
 */
export const MIN_OUTPUT_RATE_WINDOW_MS = 250;

/**
 * Timing for the model request in flight. `iterationStartedAt` is the bracket the fallback uses
 * when a provider never streams a chunk (it sends the whole answer at once), because there is no
 * stream span to measure in that case.
 */
export interface GenerationWindow {
	iterationStartedAt: number | null;
	streamStartedAt: number | null;
	streamEndedAt: number | null;
}

/** A fresh iteration bracket: the previous request's stream span must not leak into this one. */
export function beginGenerationIteration(at: number): GenerationWindow {
	return { iterationStartedAt: at, streamStartedAt: null, streamEndedAt: null };
}

/**
 * Stamps one streamed chunk. The first chunk opens the window and every later chunk moves its end,
 * so the span grows with the answer instead of being guessed from an average.
 */
export function markGenerationDelta(window: GenerationWindow | undefined, at: number): GenerationWindow {
	const base = window ?? { iterationStartedAt: null, streamStartedAt: null, streamEndedAt: null };
	return {
		iterationStartedAt: base.iterationStartedAt,
		streamStartedAt: base.streamStartedAt ?? at,
		streamEndedAt: at,
	};
}

/**
 * Turns a finished request into a rate, or null when the sample is not worth showing.
 *
 * `outputTokens` is that request's delta, i.e. what the provider billed as output for it. It
 * includes reasoning and tool-call tokens, so the figure is generated tokens per second rather
 * than prose per second — the tooltip says so.
 */
export function resolveOutputRate(input: {
	window: GenerationWindow | undefined;
	outputTokens: number | null | undefined;
	at: number;
}): RuntimeTaskOutputRate | null {
	const outputTokens = input.outputTokens;
	if (typeof outputTokens !== "number" || !Number.isFinite(outputTokens) || outputTokens <= 0) {
		return null;
	}
	const windowMs = resolveWindowMs(input.window, input.at);
	if (windowMs === null || windowMs < MIN_OUTPUT_RATE_WINDOW_MS) {
		return null;
	}
	const value = Math.round((outputTokens / (windowMs / 1000)) * 10) / 10;
	if (!Number.isFinite(value) || value <= 0) {
		return null;
	}
	return {
		value,
		outputTokens: Math.floor(outputTokens),
		windowMs: Math.round(windowMs),
		at: input.at,
	};
}

/**
 * The streamed span when the request actually streamed, otherwise the request bracket. A request
 * that streamed is measured on its stream alone: adding the wait for the first token to a streamed
 * answer would understate the model and overstate the network.
 */
function resolveWindowMs(window: GenerationWindow | undefined, at: number): number | null {
	if (!window) {
		return null;
	}
	const { streamStartedAt, streamEndedAt, iterationStartedAt } = window;
	if (streamStartedAt !== null && streamEndedAt !== null && streamEndedAt > streamStartedAt) {
		return streamEndedAt - streamStartedAt;
	}
	if (iterationStartedAt !== null && at > iterationStartedAt) {
		return at - iterationStartedAt;
	}
	return null;
}
