import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AutoContinuePill } from "@/components/shared/auto-continue-pill";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "awaiting_review",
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
		autoContinueCount: 0,
		autoContinueCostUsd: null,
		...overrides,
	};
}

describe("AutoContinuePill", () => {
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
			root.render(<AutoContinuePill summary={summary} />);
		});
	}

	it("renders nothing for a task auto-continue never touched", () => {
		render(createSummary());

		expect(container.textContent).toBe("");
	});

	it("counts the nudges it sent", () => {
		render(createSummary({ autoContinueCount: 2 }));

		expect(container.textContent).toBe("Auto-continue ×2");
	});

	it("says the agent said it was done instead of nagging about a missing nudge", () => {
		render(
			createSummary({
				reportedKanbanStatus: "complete",
				lastAutoContinueDecision: {
					action: "stop",
					reason: "status_complete",
					source: "heuristic",
					at: 1,
					error: null,
				},
			}),
		);

		expect(container.textContent).toBe("");
	});

	it("surfaces the case that used to be invisible: work left, but no nudge", () => {
		render(
			createSummary({
				reportedKanbanStatus: "partial",
				lastAutoContinueDecision: { action: "stop", reason: "plan_mode", source: "heuristic", at: 1, error: null },
			}),
		);

		expect(container.textContent).toBe("No nudge");
		const title = container.querySelector("[title]")?.getAttribute("title");
		expect(title).toContain("did not nudge");
		expect(title).toContain("Agent reported: work left (partial)");
		expect(title).toContain("the agent only produced a plan");
	});

	it("passes an unrecognised reason through rather than hiding it", () => {
		render(
			createSummary({
				reportedKanbanStatus: "partial",
				lastAutoContinueDecision: {
					action: "stop",
					reason: "Jev P(finished)=0.850 >= 0.7.",
					source: "judge",
					at: 1,
					error: null,
				},
			}),
		);

		const title = container.querySelector("[title]")?.getAttribute("title");
		expect(title).toContain("Jev P(finished)=0.850 >= 0.7. (judge)");
	});
});
