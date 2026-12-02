import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TaskCostPill } from "@/components/shared/task-cost-pill";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "running",
		agentId: "cline",
		workspacePath: null,
		pid: null,
		startedAt: null,
		updatedAt: 1,
		lastOutputAt: null,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		usage: null,
		carriedCostUsd: null,
		autoContinueCostUsd: null,
		...overrides,
	};
}

describe("TaskCostPill", () => {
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

	function render(summary: RuntimeTaskSessionSummary | null): void {
		act(() => {
			root.render(<TaskCostPill summary={summary} />);
		});
	}

	it("renders nothing for a task without a session summary", () => {
		render(null);

		expect(container.textContent).toBe("");
	});

	it("renders nothing when the provider does not report a cost", () => {
		render(
			createSummary({
				usage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: null },
			}),
		);

		expect(container.textContent).toBe("");
	});

	it("shows the task total, not just the current session", () => {
		render(
			createSummary({
				usage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 0.42 },
				carriedCostUsd: 1.5,
			}),
		);

		expect(container.textContent).toBe("$1.92");
	});

	it("collapses sub-cent spend instead of showing a free task", () => {
		render(
			createSummary({
				usage: { inputTokens: 10, outputTokens: 1, cacheReadTokens: 0, cacheWriteTokens: 0, totalCostUsd: 0.0002 },
			}),
		);

		expect(container.textContent).toBe("<$0.01");
	});

	it("explains the total in the tooltip", () => {
		render(
			createSummary({
				usage: {
					inputTokens: 42_000,
					outputTokens: 3_500,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
					totalCostUsd: 0.42,
				},
				autoContinueCostUsd: 0.0021,
			}),
		);

		const pill = container.querySelector("[title]");
		expect(pill?.getAttribute("title")).toBe(
			[
				"Task total: $0.4221",
				"This session: $0.4200",
				"Auto-continue: $0.0021",
				"Input: 42,000 tokens",
				"Output: 3,500 tokens",
			].join("\n"),
		);
	});
});
