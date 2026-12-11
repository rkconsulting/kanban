import { describe, expect, it } from "vitest";
import {
	beginGenerationIteration,
	type GenerationWindow,
	MIN_OUTPUT_RATE_WINDOW_MS,
	markGenerationDelta,
	resolveOutputRate,
} from "../../../src/cline-sdk/cline-generation-rate";

function windowAt(input: Partial<GenerationWindow>): GenerationWindow {
	return { iterationStartedAt: null, streamStartedAt: null, streamEndedAt: null, ...input };
}

describe("markGenerationDelta", () => {
	it("opens the window on the first chunk and extends it with every later one", () => {
		const first = markGenerationDelta(undefined, 1_000);
		const second = markGenerationDelta(first, 1_400);

		expect(first).toEqual({ iterationStartedAt: null, streamStartedAt: 1_000, streamEndedAt: 1_000 });
		expect(second.streamStartedAt).toBe(1_000);
		expect(second.streamEndedAt).toBe(1_400);
	});

	it("keeps the bracket of the iteration it belongs to", () => {
		const iteration = beginGenerationIteration(500);

		expect(markGenerationDelta(iteration, 900).iterationStartedAt).toBe(500);
	});
});

describe("resolveOutputRate", () => {
	it("measures the request's own streamed span, not the whole request", () => {
		const rate = resolveOutputRate({
			window: windowAt({ iterationStartedAt: 1_000, streamStartedAt: 3_000, streamEndedAt: 5_000 }),
			outputTokens: 240,
			at: 5_000,
		});

		// 240 tokens over the 2 s the chunks actually arrived in; the 2 s wait for the first token is
		// latency, not throughput, and would have halved the figure.
		expect(rate).toEqual({ value: 120, outputTokens: 240, windowMs: 2_000, at: 5_000 });
	});

	it("falls back to the request bracket when the provider streamed nothing", () => {
		const rate = resolveOutputRate({
			window: windowAt({ iterationStartedAt: 1_000 }),
			outputTokens: 100,
			at: 3_000,
		});

		expect(rate).toEqual({ value: 50, outputTokens: 100, windowMs: 2_000, at: 3_000 });
	});

	it("rounds to one decimal", () => {
		const rate = resolveOutputRate({
			window: windowAt({ streamStartedAt: 0, streamEndedAt: 3_000 }),
			outputTokens: 100,
			at: 3_000,
		});

		expect(rate?.value).toBe(33.3);
	});

	it("drops a sample whose window is too short to mean anything", () => {
		const rate = resolveOutputRate({
			window: windowAt({ streamStartedAt: 1_000, streamEndedAt: 1_000 + MIN_OUTPUT_RATE_WINDOW_MS - 1 }),
			outputTokens: 400,
			at: 1_000 + MIN_OUTPUT_RATE_WINDOW_MS - 1,
		});

		expect(rate).toBeNull();
	});

	it("drops a request that reported no output tokens", () => {
		const window = windowAt({ streamStartedAt: 0, streamEndedAt: 2_000 });

		expect(resolveOutputRate({ window, outputTokens: 0, at: 2_000 })).toBeNull();
		expect(resolveOutputRate({ window, outputTokens: null, at: 2_000 })).toBeNull();
		expect(resolveOutputRate({ window, outputTokens: Number.NaN, at: 2_000 })).toBeNull();
	});

	it("has nothing to measure without a window", () => {
		expect(resolveOutputRate({ window: undefined, outputTokens: 100, at: 2_000 })).toBeNull();
		expect(resolveOutputRate({ window: windowAt({}), outputTokens: 100, at: 2_000 })).toBeNull();
	});
});
