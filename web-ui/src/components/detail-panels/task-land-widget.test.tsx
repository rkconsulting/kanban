import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";
import { TaskLandWidget } from "./task-land-widget";

const input = {
	headline: "Land auto-continue opt-out",
	subtitle: "Moves the switch onto the session summary.",
	whatChanged: "Added a per-task switch and carried it across rebuilds.",
	nextSteps: "none",
	acceptance: "The badge survives a reload.",
	message: "[FEAT] per-task opt-out",
};

function createMessage(options: {
	output?: Record<string, unknown>;
	error?: string;
	progress?: ClineChatMessage["meta"] extends null | undefined
		? never
		: NonNullable<ClineChatMessage["meta"]>["toolProgress"];
}): ClineChatMessage {
	const sections = ["Tool: task_land", "Input:", JSON.stringify(input)];
	if (options.output) {
		sections.push("Output:", JSON.stringify(options.output));
	}
	if (options.error) {
		sections.push("Error:", options.error);
	}
	return {
		id: "message-1",
		role: "tool",
		content: sections.join("\n"),
		createdAt: 1,
		meta: {
			toolName: "task_land",
			toolCallId: "call-1",
			hookEventName: options.output || options.error ? "tool_call_end" : "tool_call_start",
			...(options.progress ? { toolProgress: options.progress } : {}),
		},
	};
}

let container: HTMLDivElement;
let root: Root;
let previousScrollIntoView: typeof Element.prototype.scrollIntoView | undefined;
let scrollIntoViewMock: Mock<typeof Element.prototype.scrollIntoView>;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	previousScrollIntoView = Element.prototype.scrollIntoView;
	scrollIntoViewMock = vi.fn<typeof Element.prototype.scrollIntoView>();
	Element.prototype.scrollIntoView = scrollIntoViewMock;
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	Element.prototype.scrollIntoView = previousScrollIntoView ?? vi.fn();
});

function renderWidget(message: ClineChatMessage): void {
	act(() => root.render((<TaskLandWidget message={message} />) as ReactNode));
}

function findButton(label: string): HTMLButtonElement | null {
	return (
		Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.includes(label)) ?? null
	);
}

describe("TaskLandWidget", () => {
	it("shows the agent's headline and subtitle while the land runs", () => {
		renderWidget(createMessage({}));

		expect(container.textContent).toContain("Land auto-continue opt-out");
		expect(container.textContent).toContain("Moves the switch onto the session summary.");
		expect(container.querySelector('[title^="Kanban observed"]')).toBeNull();
	});

	it("shows the two checks and the land message when the work is pushed", () => {
		renderWidget(
			createMessage({
				output: {
					outcome: "landed",
					pushed: true,
					committed: true,
					commitId: "abc1234",
					targetBranch: "main",
					message: "Committed and pushed abc1234 to main.",
					conflictFiles: [],
					outputTail: ["Test Files  117 passed (117)"],
				},
			}),
		);

		expect(container.textContent).toContain("Committed and pushed abc1234 to main.");
		expect(container.querySelector('[title^="Kanban observed the work committed and pushed"]')).not.toBeNull();
	});

	it("opens the summary with the sections and the captured output", () => {
		renderWidget(
			createMessage({
				output: {
					outcome: "landed",
					pushed: true,
					committed: true,
					message: "Committed and pushed abc1234 to main.",
					conflictFiles: [],
					outputTail: ["Running pre-commit checks...", "Test Files  117 passed (117)"],
				},
			}),
		);

		const summaryButton = findButton("Summary");
		expect(summaryButton).not.toBeNull();
		expect(summaryButton?.getAttribute("aria-expanded")).toBe("false");
		act(() => summaryButton?.click());

		// The report belongs to the tool call that produced it, so it unfolds in that row instead of
		// in a modal that hides the headline, the checks and the land line beside it.
		expect(summaryButton?.getAttribute("aria-expanded")).toBe("true");
		expect(container.textContent).toContain("What changed");
		expect(container.textContent).toContain("Added a per-task switch and carried it across rebuilds.");
		expect(container.textContent).toContain("How to tell it is done");
		expect(container.textContent).toContain("Test Files  117 passed");
		expect(document.querySelector('[role="dialog"]')).toBeNull();
	});

	it("folds the summary away again", () => {
		renderWidget(
			createMessage({
				output: { outcome: "landed", pushed: true, committed: true, message: "Landed.", conflictFiles: [] },
			}),
		);

		const summaryButton = findButton("Summary");
		act(() => summaryButton?.click());
		expect(container.textContent).toContain("What changed");

		act(() => summaryButton?.click());
		expect(container.textContent).not.toContain("What changed");
		expect(summaryButton?.getAttribute("aria-expanded")).toBe("false");
	});

	it("reveals the summary it just opened", () => {
		// A land ends the turn, so its row is usually the last one in the transcript: a report that
		// unfolds below the fold would make the click look like it did nothing.
		renderWidget(
			createMessage({
				output: { outcome: "landed", pushed: true, committed: true, message: "Landed.", conflictFiles: [] },
			}),
		);

		act(() => findButton("Summary")?.click());

		expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
		// The card is aligned to the top of the transcript, not the panel: the box then reads as one
		// unit sitting inside the frame the top bar and sidebar leave. `this` here is the card root.
		expect(scrollIntoViewMock).toHaveBeenLastCalledWith({ block: "start" });
		expect(scrollIntoViewMock.mock.instances[0]).toBe(container.firstElementChild);
	});

	it("shows the deterministic review in the summary", () => {
		renderWidget(
			createMessage({
				output: {
					outcome: "landed",
					pushed: true,
					committed: true,
					message: "Committed and pushed abc1234 to main.",
					conflictFiles: [],
					outputTail: [],
					review: {
						verdict: "needs_human",
						summary: "Source files changed but no test file did; check the change has coverage.",
						checks: [
							{ id: "tests-touched", status: "warn", message: "Source files changed but no test file did." },
						],
					},
				},
			}),
		);

		const summaryButton = findButton("Summary");
		act(() => summaryButton?.click());

		expect(container.textContent).toContain("Review");
		expect(container.textContent).toContain("Source files changed but no test file did.");
	});

	it("keeps the summary closed until the work has actually landed", () => {
		renderWidget(createMessage({}));

		// The sections describe an outcome, so offering them while the land is still running would
		// show a summary of something that has not happened yet.
		expect(findButton("Summary")).toBeNull();
	});

	it("shows the step ladder with the running step marked", () => {
		renderWidget(
			createMessage({
				progress: { phase: "integrate", label: "integrating origin/main", elapsedMs: 12_000 },
			}),
		);

		const steps = Array.from(container.querySelectorAll("ol li"));
		expect(steps.map((step) => step.textContent)).toEqual(["Commit", "Integrate", "Push", "Checkout"]);
		const current = container.querySelector('[aria-current="step"]');
		expect(current?.textContent).toBe("Integrate");
	});

	it("marks the step a failed land stopped at", () => {
		renderWidget(
			createMessage({
				output: { outcome: "conflicted", stage: "push", message: "The push was rejected.", conflictFiles: [] },
			}),
		);

		// No step is "current" any more, and the one that stopped is the red one.
		expect(container.querySelector('[aria-current="step"]')).toBeNull();
		expect(container.textContent).toContain("stopped at push");
	});

	it("shows the test-file bar as soon as the denominator is known", () => {
		// The land reports the project's total before it starts, so the bar is meaningful from the
		// first painted frame instead of appearing only after the first file finished.
		renderWidget(
			createMessage({
				progress: {
					phase: "commit",
					label: "running the repository pre-commit hook",
					elapsedMs: 1_000,
					filesTotal: 125,
				},
			}),
		);

		expect(container.textContent).toContain("0/125 test files");
	});

	it("shows the failure, its stage and the conflicted files", () => {
		renderWidget(
			createMessage({
				output: {
					outcome: "conflicted",
					pushed: false,
					committed: true,
					stage: "integrate",
					message: "The integration stopped on conflicts.",
					conflictFiles: ["src/a.ts"],
					outputTail: [],
				},
			}),
		);

		expect(container.textContent).toContain("The integration stopped on conflicts.");
		expect(container.textContent).toContain("integrate");
		expect(container.textContent).toContain("Conflicts: src/a.ts");
		expect(container.querySelector(".border-status-red\\/50")).not.toBeNull();
	});
});
