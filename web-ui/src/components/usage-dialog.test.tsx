import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UsageDialog } from "@/components/usage-dialog";
import type {
	RuntimeUsageGroup,
	RuntimeUsageOverviewResponse,
	RuntimeUsageRange,
	RuntimeUsageTotals,
} from "@/runtime/types";

function totals(overrides: Partial<RuntimeUsageTotals> = {}): RuntimeUsageTotals {
	return {
		requests: 4,
		unpricedRequests: 0,
		inputTokens: 5000,
		outputTokens: 900,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		costUsd: 0.5,
		rate: { value: 42, outputTokens: 900, windowMs: 21_000, samples: 4 },
		...overrides,
	};
}

function group(overrides: Partial<RuntimeUsageGroup> = {}): RuntimeUsageGroup {
	return {
		kind: "agent",
		providerId: "openrouter",
		modelId: "deepseek/deepseek-v3.2",
		totals: totals(),
		previous: totals({ costUsd: 0.25, rate: { value: 84, outputTokens: 900, windowMs: 10_700, samples: 4 } }),
		...overrides,
	};
}

function overview(overrides: Partial<RuntimeUsageOverviewResponse> = {}): RuntimeUsageOverviewResponse {
	return {
		generatedAt: 0,
		range: "week",
		historyStart: new Date(2026, 11, 1).getTime(),
		storePath: "/home/u/.cline/kanban/usage",
		today: { totals: totals({ costUsd: 2 }), previous: totals({ costUsd: 1 }) },
		week: { totals: totals({ costUsd: 9 }), previous: totals({ costUsd: 10 }) },
		series: [
			{ date: "2026-12-15", requests: 2, outputTokens: 400, costUsd: 1, unpricedRequests: 0, rateValue: 40 },
			{ date: "2026-12-16", requests: 4, outputTokens: 900, costUsd: 2, unpricedRequests: 0, rateValue: 42 },
		],
		byProvider: [{ ...group(), modelId: "" }],
		byModel: [group()],
		byProject: [{ projectPath: "/repo/one", totals: totals() }],
		...overrides,
	};
}

describe("UsageDialog", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;
	const ranges: RuntimeUsageRange[] = [];

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		ranges.length = 0;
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

	function render(next: RuntimeUsageOverviewResponse | null, range: RuntimeUsageRange = "week"): void {
		act(() => {
			root.render(
				<UsageDialog
					open
					onOpenChange={() => undefined}
					overview={next}
					isLoading={false}
					isError={false}
					range={range}
					onRangeChange={(nextRange) => ranges.push(nextRange)}
				/>,
			);
		});
	}

	it("shows today and this week with their comparison basis", () => {
		render(overview());
		const text = document.body.textContent ?? "";
		expect(text).toContain("Today");
		expect(text).toContain("$2.00");
		expect(text).toContain("This week");
		expect(text).toContain("$9.00");
		expect(text).toContain("requests");
		expect(document.body.querySelectorAll("[data-testid='usage-period-card']")).toHaveLength(2);
	});

	it("charts the daily series and lists provider, model and project", () => {
		render(overview());
		expect(document.body.querySelectorAll("[data-testid='usage-daily-bar']")).toHaveLength(2);
		const text = document.body.textContent ?? "";
		expect(text).toContain("deepseek/deepseek-v3.2");
		expect(text).toContain("openrouter");
		expect(text).toContain("/repo/one");
		expect(text).toContain("42.0 tok/s");
	});

	it("says when a provider reported no price instead of showing a free total", () => {
		render(
			overview({
				byModel: [group({ totals: totals({ costUsd: null, unpricedRequests: 2 }) })],
			}),
		);
		expect(document.body.textContent).toContain("2 requests had no price reported");
	});

	it("asks the parent for another range", () => {
		render(overview());
		const monthButton = Array.from(document.body.querySelectorAll("button")).find(
			(candidate) => candidate.textContent === "30 days",
		);
		act(() => {
			monthButton?.click();
		});
		expect(ranges).toEqual(["month"]);
	});

	it("says when there is no history yet", () => {
		render(overview({ series: [], historyStart: null }));
		expect(document.body.textContent).toContain("No spend recorded yet");
		expect(document.body.textContent).toContain("no history yet");
	});
});
