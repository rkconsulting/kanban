import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AutoContinueDiagnostics } from "@/components/detail-panels/auto-continue-diagnostics";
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

const NUDGED = createSummary({
	autoContinueCount: 2,
	lastAutoContinueDecision: { action: "continue", reason: "status_partial", source: "judge", at: 1, error: null },
});

const SWITCHED_OFF = createSummary({ autoContinueCount: 1, autoContinueDisabled: true });

const JUDGE_FAILED = createSummary({
	reportedKanbanStatus: "partial",
	lastAutoContinueDecision: {
		action: "stop",
		reason: "judge_failed: Decisions request failed (403)",
		source: "judge",
		at: 1,
		error: "Decisions request failed (403)",
	},
});

describe("AutoContinueDiagnostics", () => {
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
			root.render(<AutoContinueDiagnostics summary={summary} />);
		});
	}

	const trigger = () => container.querySelector<HTMLElement>('[data-testid="auto-continue-diagnostics"]');

	it("renders nothing for a clean stop", () => {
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

		expect(trigger()).toBeNull();
	});

	it("is the same box as the cost pill beside it, not a taller control", () => {
		render(NUDGED);

		// The footer row aligns on a shared bottom line, so the badge has to match the cost pill's
		// height. `h-7` is what made it stand a full control-height proud of it.
		expect(trigger()?.textContent).toBe("Auto-continue ×2");
		expect(trigger()?.className).toContain("px-1.5");
		expect(trigger()?.className).toContain("py-0.5");
		expect(trigger()?.className).toContain("text-xs");
		expect(trigger()?.className).not.toContain("h-7");
		expect(trigger()?.className).toContain("text-status-orange");
	});

	it("turns a judge outage into a red badge", () => {
		render(JUDGE_FAILED);

		expect(trigger()?.textContent).toBe("Nudge failed");
		expect(trigger()?.className).toContain("text-status-red");
		expect(trigger()?.className).not.toContain("text-status-orange");
		expect(trigger()?.getAttribute("title")).toContain("The judge could not be reached");
	});

	/** The popover renders into a portal on `document.body`, so buttons are searched there. */
	function popoverButton(label: string): HTMLButtonElement | undefined {
		return Array.from(document.body.querySelectorAll("button")).find(
			(candidate) => candidate.textContent?.trim() === label,
		);
	}

	function renderWithSwitch(
		summary: RuntimeTaskSessionSummary,
		onSetNudgeDisabled = vi.fn(),
	): typeof onSetNudgeDisabled {
		act(() => {
			root.render(<AutoContinueDiagnostics summary={summary} onSetNudgeDisabled={onSetNudgeDisabled} />);
		});
		act(() => {
			trigger()?.click();
		});
		return onSetNudgeDisabled;
	}

	it("offers the per-task switch inside the popover", () => {
		const onSetNudgeDisabled = renderWithSwitch(NUDGED);

		const button = popoverButton("Don't nudge this task");
		expect(button).toBeTruthy();
		act(() => {
			button?.click();
		});
		expect(onSetNudgeDisabled).toHaveBeenCalledWith(true);
	});

	it("offers the way back once nudges are off for the task", () => {
		const onSetNudgeDisabled = renderWithSwitch(SWITCHED_OFF);

		expect(trigger()?.textContent).toBe("Nudges off");
		const button = popoverButton("Allow nudges again");
		expect(button).toBeTruthy();
		act(() => {
			button?.click();
		});
		expect(onSetNudgeDisabled).toHaveBeenCalledWith(false);
	});

	it("hides the switch where there is no runtime handler to call", () => {
		render(NUDGED);
		act(() => {
			trigger()?.click();
		});

		expect(popoverButton("Don't nudge this task")).toBeUndefined();
	});
});
