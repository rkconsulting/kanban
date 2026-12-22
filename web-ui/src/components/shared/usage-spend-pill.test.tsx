import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UsageSpendPill } from "@/components/shared/usage-spend-pill";
import type { RuntimeUsageOverviewResponse, RuntimeUsageTotals } from "@/runtime/types";

function totals(overrides: Partial<RuntimeUsageTotals> = {}): RuntimeUsageTotals {
	return {
		requests: 3,
		unpricedRequests: 0,
		inputTokens: 100,
		outputTokens: 50,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		costUsd: 1,
		rate: null,
		...overrides,
	};
}

function overview(overrides: Partial<RuntimeUsageOverviewResponse> = {}): RuntimeUsageOverviewResponse {
	return {
		generatedAt: 0,
		range: "week",
		historyStart: 0,
		storePath: "/tmp/usage",
		today: { totals: totals({ costUsd: 2 }), previous: totals({ costUsd: 1 }) },
		week: { totals: totals({ costUsd: 9 }), previous: totals({ costUsd: 10 }) },
		series: [],
		byProvider: [],
		byModel: [],
		byProject: [],
		...overrides,
	};
}

describe("UsageSpendPill", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;
	let opened: number;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		opened = 0;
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

	function render(next: RuntimeUsageOverviewResponse | null): void {
		act(() => {
			root.render(
				<UsageSpendPill
					overview={next}
					onOpen={() => {
						opened += 1;
					}}
				/>,
			);
		});
	}

	function pill(): HTMLButtonElement | null {
		return container.querySelector<HTMLButtonElement>("[data-testid='usage-spend-pill']");
	}

	it("shows today and this week with their trends", () => {
		render(overview());
		const text = pill()?.textContent ?? "";
		expect(text).toContain("$2.00");
		expect(text).toContain("today");
		expect(text).toContain("+100%");
		expect(text).toContain("$9.00");
		expect(text).toContain("wk");
		expect(text).toContain("-10%");
	});

	it("explains the comparison basis in its title", () => {
		render(overview());
		expect(pill()?.getAttribute("title")).toContain("vs yesterday at this time");
	});

	it("renders an unknown figure instead of a confident zero", () => {
		render(
			overview({
				today: { totals: totals({ costUsd: null }), previous: null },
				week: { totals: totals({ costUsd: null }), previous: null },
			}),
		);
		const text = pill()?.textContent ?? "";
		expect(text).toContain("—");
		expect(text).not.toContain("$0.00");
		expect(container.querySelector("[data-testid='usage-today-trend']")).toBeNull();
	});

	it("opens the dialog on click", () => {
		render(overview());
		act(() => {
			pill()?.click();
		});
		expect(opened).toBe(1);
	});

	it("renders a placeholder figure before the first response", () => {
		render(null);
		expect(pill()?.textContent).toContain("—");
	});
});
