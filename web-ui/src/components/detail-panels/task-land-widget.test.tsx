import type { ReactNode } from "react";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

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

function createMessage(options: { output?: Record<string, unknown>; error?: string }): ClineChatMessage {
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
		},
	};
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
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
		act(() => summaryButton?.click());

		expect(document.body.textContent).toContain("What changed");
		expect(document.body.textContent).toContain("Added a per-task switch and carried it across rebuilds.");
		expect(document.body.textContent).toContain("How to tell it is done");
		expect(document.body.textContent).toContain("Test Files  117 passed");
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

		expect(document.body.textContent).toContain("Review");
		expect(document.body.textContent).toContain("Source files changed but no test file did.");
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
