import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { CLINE_METER_BOX_CLASS } from "@/components/detail-panels/cline-meter-box";
import { ClineOutputRateMeter, formatOutputRate } from "@/components/detail-panels/cline-output-rate-meter";
import type { RuntimeTaskOutputRate, RuntimeTaskOutputRateAverage } from "@/runtime/types";

function createRate(overrides: Partial<RuntimeTaskOutputRate> = {}): RuntimeTaskOutputRate {
	return { value: 38.24, outputTokens: 640, windowMs: 16_800, at: 1_700_000_000_000, ...overrides };
}

function createAverage(overrides: Partial<RuntimeTaskOutputRateAverage> = {}): RuntimeTaskOutputRateAverage {
	return { value: 41.63, outputTokens: 7_340, windowMs: 176_300, samples: 12, at: 1_700_000_000_000, ...overrides };
}

describe("ClineOutputRateMeter", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	function render(
		outputRate: RuntimeTaskOutputRate | null | undefined,
		taskAverage: RuntimeTaskOutputRateAverage | null | undefined = null,
	): void {
		act(() => {
			root.render(<ClineOutputRateMeter outputRate={outputRate} taskAverage={taskAverage} />);
		});
	}

	it("shows the measured rate in the composer's caption style", () => {
		render(createRate());

		expect(container.textContent).toBe("38.2 tok/s");
		for (const className of CLINE_METER_BOX_CLASS.split(" ")) {
			expect(container.firstElementChild?.classList.contains(className)).toBe(true);
		}
		expect(container.firstElementChild?.classList.contains("tabular-nums")).toBe(true);
	});

	it("explains the sample instead of asserting a bare number", () => {
		render(createRate({ outputTokens: 640, windowMs: 16_800 }));

		const title = container.firstElementChild?.getAttribute("title") ?? "";
		expect(title).toContain("640 output tokens");
		expect(title).toContain("16.8s");
		expect(title).toContain("reasoning and tool-call tokens");
		// Without an average the tooltip must not promise one.
		expect(title).not.toContain("Task average");
	});

	it("puts the task average in parentheses beside the live reading", () => {
		render(createRate({ value: 38.24 }), createAverage({ value: 41.63 }));

		expect(container.textContent).toBe("38.2 tok/s (avg 41.6)");
	});

	it("describes the average as a weighted total of every measured request", () => {
		render(createRate(), createAverage({ samples: 12, outputTokens: 7_340, windowMs: 176_300 }));

		const title = container.firstElementChild?.getAttribute("title") ?? "";
		expect(title).toContain("Task average: 41.6 tok/s over 12 requests");
		expect(title).toContain("7340 tokens in 176s");
		expect(title).toContain("weighted by generation time");
	});

	it("hides the parenthetical until the average covers more than one request", () => {
		// A single sample would only restate the live figure as "(avg 38.2)".
		render(createRate(), createAverage({ value: 38.24, samples: 1 }));

		expect(container.textContent).toBe("38.2 tok/s");
	});

	it("renders the live reading alone when no average exists", () => {
		render(createRate(), null);
		expect(container.textContent).toBe("38.2 tok/s");

		render(createRate(), createAverage({ value: 0 }));
		expect(container.textContent).toBe("38.2 tok/s");
	});

	it("renders nothing when no request has been measured", () => {
		// A PTY agent reports no usage at all; showing "0 tok/s" would invent a measurement.
		render(null);
		expect(container.childElementCount).toBe(0);

		render(undefined);
		expect(container.childElementCount).toBe(0);
	});

	it("renders nothing for a rate that carries no usable value", () => {
		render(createRate({ value: 0 }));
		expect(container.childElementCount).toBe(0);

		render(createRate({ value: Number.NaN }));
		expect(container.childElementCount).toBe(0);
	});
});

describe("formatOutputRate", () => {
	it("keeps one decimal below 100 and rounds above it", () => {
		expect(formatOutputRate(38.24)).toBe("38.2");
		expect(formatOutputRate(99.9)).toBe("99.9");
		expect(formatOutputRate(139.6)).toBe("140");
	});

	it("never renders a non-finite or negative figure", () => {
		expect(formatOutputRate(0)).toBe("0");
		expect(formatOutputRate(-5)).toBe("0");
		expect(formatOutputRate(Number.NaN)).toBe("0");
	});
});
