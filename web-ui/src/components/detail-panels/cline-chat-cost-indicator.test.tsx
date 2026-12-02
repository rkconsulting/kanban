import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ClineChatCostIndicator } from "@/components/detail-panels/cline-chat-cost-indicator";
import type { RuntimeTaskSessionUsage } from "@/runtime/types";

function createUsage(overrides: Partial<RuntimeTaskSessionUsage> = {}): RuntimeTaskSessionUsage {
	return {
		inputTokens: 42_000,
		outputTokens: 3_500,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		totalCostUsd: 0.42,
		...overrides,
	};
}

describe("ClineChatCostIndicator", () => {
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

	function render(usage: RuntimeTaskSessionUsage | null): void {
		act(() => {
			root.render(<ClineChatCostIndicator usage={usage} />);
		});
	}

	it("renders nothing before any usage is reported", () => {
		render(null);

		expect(container.textContent).toBe("");
	});

	it("renders nothing when the provider does not report a cost", () => {
		render(createUsage({ totalCostUsd: null }));

		expect(container.textContent).toBe("");
	});

	it("renders nothing while the cost is still zero", () => {
		render(createUsage({ totalCostUsd: 0 }));

		expect(container.textContent).toBe("");
	});

	it("shows the dollar cost", () => {
		render(createUsage());

		expect(container.textContent).toBe("$0.42");
	});

	it("collapses sub-cent spend instead of showing a free session", () => {
		render(createUsage({ totalCostUsd: 0.0002 }));

		expect(container.textContent).toBe("<$0.01");
	});

	it("breaks the tokens down in the tooltip", () => {
		render(createUsage({ cacheReadTokens: 12_000, cacheWriteTokens: 800 }));

		const indicator = container.querySelector("[title]");
		expect(indicator?.getAttribute("title")).toBe(
			[
				"Session cost: $0.4200",
				"Input: 42,000 tokens",
				"Output: 3,500 tokens",
				"Cache read: 12,000 tokens",
				"Cache write: 800 tokens",
			].join("\n"),
		);
		expect(indicator?.textContent).toBe("$0.42");
	});

	it("omits cache lines when no cache tokens were reported", () => {
		render(createUsage());

		const indicator = container.querySelector("[title]");
		expect(indicator?.getAttribute("title")).toBe(
			["Session cost: $0.4200", "Input: 42,000 tokens", "Output: 3,500 tokens"].join("\n"),
		);
	});
});
