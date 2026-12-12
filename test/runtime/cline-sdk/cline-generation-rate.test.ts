import { describe, expect, it } from "vitest";
import {
	accumulateOutputRateAverage,
	beginGenerationIteration,
	type GenerationWindow,
	MIN_OUTPUT_RATE_WINDOW_MS,
	markGenerationDelta,
	resolveOutputRate,
} from "../../../src/cline-sdk/cline-generation-rate";
import type { RuntimeTaskOutputRate } from "../../../src/core/api-contract";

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

function rateAt(value: number, outputTokens: number, windowMs: number, at: number): RuntimeTaskOutputRate {
	return { value, outputTokens, windowMs, at };
}

describe("accumulateOutputRateAverage", () => {
	it("seeds the total with the first sample", () => {
		const average = accumulateOutputRateAverage(null, rateAt(50, 100, 2_000, 1_000));

		expect(average).toEqual({ value: 50, outputTokens: 100, windowMs: 2_000, samples: 1, at: 1_000 });
	});

	it("weights each request by the time it actually generated", () => {
		const first = accumulateOutputRateAverage(null, rateAt(50, 100, 2_000, 1_000));
		const second = accumulateOutputRateAverage(first, rateAt(300, 300, 1_000, 5_000));

		// 400 tokens over the combined 3 s. A mean of the rates would read 175 tok/s, which would let
		// the short request count as much as the long one.
		expect(second).toEqual({ value: 133.3, outputTokens: 400, windowMs: 3_000, samples: 2, at: 5_000 });
	});

	it("leaves the total untouched when a sample was not worth measuring", () => {
		const measured = accumulateOutputRateAverage(null, rateAt(50, 100, 2_000, 1_000));

		// `resolveOutputRate` rejected a sample: it must not dilute or reset the average.
		expect(accumulateOutputRateAverage(measured, null)).toBe(measured);
		expect(accumulateOutputRateAverage(null, null)).toBeNull();
		expect(accumulateOutputRateAverage(undefined, null)).toBeNull();
	});

	it("counts every accepted request and remembers the newest timestamp", () => {
		let average = accumulateOutputRateAverage(null, rateAt(50, 100, 2_000, 1_000));
		average = accumulateOutputRateAverage(average, rateAt(50, 100, 2_000, 3_000));
		average = accumulateOutputRateAverage(average, rateAt(20, 40, 2_000, 9_000));

		expect(average?.samples).toBe(3);
		expect(average?.at).toBe(9_000);
		expect(average?.outputTokens).toBe(240);
		expect(average?.windowMs).toBe(6_000);
		expect(average?.value).toBe(40);
	});
});
