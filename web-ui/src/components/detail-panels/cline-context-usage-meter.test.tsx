import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ClineContextUsageMeter } from "@/components/detail-panels/cline-context-usage-meter";

function hasClass(element: Element | null, className: string): boolean {
	return element?.classList.contains(className) ?? false;
}

describe("ClineContextUsageMeter", () => {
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

	function render(contextTokens: number | null, contextWindowTokens: number | null): void {
		act(() => {
			root.render(
				<ClineContextUsageMeter contextTokens={contextTokens} contextWindowTokens={contextWindowTokens} />,
			);
		});
	}

	it("renders nothing until a token count is known", () => {
		render(null, 200_000);

		// The meter must be visible before the first usage event instead of popping in later.
		expect(container.textContent).toContain("0/200k");
	});

	it("starts at zero when the token count is missing or invalid", () => {
		render(null, 200_000);

		const progressBar = container.querySelector("[role='progressbar']");
		expect(progressBar?.getAttribute("aria-valuenow")).toBe("0");
	});

	it("shows used and total tokens", () => {
		render(42_000, 200_000);

		expect(container.textContent).toContain("42k/200k");
	});

	it("exposes the usage as an accessible progress bar", () => {
		render(42_000, 200_000);

		const progressBar = container.querySelector("[role='progressbar']");
		expect(progressBar?.getAttribute("aria-valuenow")).toBe("21");
		expect(progressBar?.getAttribute("aria-label")).toBe("Context window usage");
	});

	it("keeps the full numbers in the tooltip", () => {
		render(42_000, 200_000);

		const meter = container.querySelector("[title]");
		expect(meter?.getAttribute("title")).toBe("42,000 of 200,000 context tokens used (21%)");
	});

	it("falls back to a token count when the window size is unknown", () => {
		render(42_000, null);

		expect(container.textContent).toContain("42k tokens");
		expect(container.querySelector("[role='progressbar']")).toBeNull();
	});

	it("clamps the bar at 100% when usage exceeds the window", () => {
		render(250_000, 200_000);

		const progressBar = container.querySelector("[role='progressbar']");
		expect(progressBar?.getAttribute("aria-valuenow")).toBe("100");
	});

	it("ignores non-positive window sizes", () => {
		render(42_000, 0);

		expect(container.querySelector("[role='progressbar']")).toBeNull();
		expect(container.textContent).toContain("42k tokens");
	});

	it("takes the model chip's control height so both bottoms sit on one line", () => {
		render(42_000, 200_000);

		const meter = container.querySelector("[title]");
		// Same box as the composer's `xs` model chip: equal heights let the row's `items-end`
		// level the two bottom edges instead of dropping the readout below the chip.
		expect(hasClass(meter, "h-6")).toBe(true);
		expect(hasClass(meter, "items-center")).toBe(true);
	});

	it("keeps that control height for the bare token count", () => {
		render(42_000, null);

		const fallback = container.querySelector("span");
		expect(hasClass(fallback, "h-6")).toBe(true);
		expect(hasClass(fallback, "items-center")).toBe(true);
	});
	function renderMeasured(contextLimitHit: { limit: number; at: number } | null): void {
		act(() => {
			root.render(
				<ClineContextUsageMeter
					contextTokens={916_223}
					contextWindowTokens={1_048_576}
					contextTokensAt={1_700_000_000_000}
					contextLimitHit={contextLimitHit}
				/>,
			);
		});
	}

	it("says when the measurement was taken", () => {
		renderMeasured(null);

		const meter = container.querySelector("[title]");
		expect(meter?.getAttribute("title")).toContain("as of the last completed request");
	});

	it("reads as over the limit when the provider rejected the request", () => {
		// 916k of 1.05M is 87 % — comfortable by the measured ratio, which is exactly why a
		// rejection (a request the meter cannot see) has to win.
		renderMeasured({ limit: 1_048_576, at: 1_700_000_000_000 });

		const meter = container.querySelector("[title]");
		expect(meter?.getAttribute("title")).toContain("rejected for exceeding the model limit");
		expect(container.textContent).toContain("916.2k/1M");
		const number = container.querySelector("span.tabular-nums");
		expect(hasClass(number, "text-status-red")).toBe(true);
	});

	function renderWithBudget(contextBudgetTokens: number | null): void {
		act(() => {
			root.render(
				<ClineContextUsageMeter
					contextTokens={916_223}
					contextWindowTokens={1_048_576}
					contextBudgetTokens={contextBudgetTokens}
				/>,
			);
		});
	}

	it("divides by the prompt budget the provider actually accepts", () => {
		// The same 916 k prompt is "87 % of 1 M" against the raw window and "93 % of 983 k" against
		// the window minus the reserved output — which is the number that decides whether the next
		// request fits.
		renderWithBudget(983_040);

		expect(container.textContent).toContain("916.2k/983k");
		const progressBar = container.querySelector("[role='progressbar']");
		expect(progressBar?.getAttribute("aria-valuenow")).toBe("93");
		expect(container.querySelector("[title]")?.getAttribute("title")).toContain("prompt budget");
	});

	it("falls back to the model window when no budget is known", () => {
		renderWithBudget(null);

		expect(container.textContent).toContain("916.2k/1M");
	});
});
