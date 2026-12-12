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

	it("drops to the count alone in the card corner's short form", () => {
		act(() => {
			root.render(<AutoContinuePill summary={createSummary({ autoContinueCount: 2 })} variant="short" overlay />);
		});

		expect(container.textContent).toBe("×2");
		// The corner hovers over card content, so the chip's fill has to be opaque; the translucent
		// tone tint would let the worktree line behind it show through.
		const badge = container.querySelector("[title]");
		expect(badge?.className).toContain("bg-surface-1");
		expect(badge?.className).not.toContain("bg-status-orange/10");
		expect(badge?.className).toContain("text-status-orange");
	});

	it("keeps the tone tint when the chip does not hover over content", () => {
		render(createSummary({ autoContinueCount: 2 }));

		expect(container.querySelector("[title]")?.className).toContain("bg-status-orange/10");
	});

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

	it("stays quiet when the agent said work remained but Kanban chose not to nudge", () => {
		// A clean stop is the expected case: "no nudge" on every finished card was noise.
		render(
			createSummary({
				reportedKanbanStatus: "partial",
				lastAutoContinueDecision: { action: "stop", reason: "plan_mode", source: "heuristic", at: 1, error: null },
			}),
		);

		expect(container.textContent).toBe("");
	});

	it("turns a failed judge into a red badge instead of a silent stop", () => {
		render(
			createSummary({
				reportedKanbanStatus: "partial",
				lastAutoContinueDecision: {
					action: "stop",
					reason: "judge_failed: Decisions request failed (403)",
					source: "judge",
					at: 1,
					error: "Decisions request failed (403)",
				},
			}),
		);

		expect(container.textContent).toBe("Nudge failed");
		const badge = container.querySelector("[title]");
		expect(badge?.className).toContain("text-status-red");
		expect(badge?.className).not.toContain("text-status-orange");
	});

	it("shows the user's own switch as a muted chip, not as an alarm", () => {
		render(createSummary({ autoContinueDisabled: true, autoContinueCount: 2 }));

		expect(container.textContent).toBe("Nudges off");
		const badge = container.querySelector("[title]");
		expect(badge?.className).toContain("text-text-secondary");
		expect(badge?.className).not.toContain("text-status-orange");
		expect(badge?.className).not.toContain("text-status-red");
	});

	it("passes an unrecognised reason through rather than hiding it", () => {
		render(
			createSummary({
				autoContinueCount: 1,
				lastAutoContinueDecision: {
					action: "continue",
					reason: "Jev P(finished)=0.310 < 0.7.",
					source: "judge",
					at: 1,
					error: null,
				},
			}),
		);

		const title = container.querySelector("[title]")?.getAttribute("title");
		expect(title).toContain("Jev P(finished)=0.310 < 0.7. (judge)");
	});
});
