// The turn guard's question reaches the card itself, not only the app-level dialog.
//
// A dismissed dialog (or a send refused while the question was open) used to leave the card with a
// red line saying "confirm to continue" and nothing to click; the panel must therefore render the
// confirmation row whenever its task has a pending guard.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClineAgentChatPanel } from "@/components/detail-panels/cline-agent-chat-panel";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";

function createSummary(overrides: Partial<RuntimeTaskSessionSummary> = {}): RuntimeTaskSessionSummary {
	return {
		taskId: "task-1",
		state: "idle",
		mode: null,
		agentId: "cline",
		workspacePath: "/tmp/worktree",
		pid: null,
		startedAt: 1,
		updatedAt: 1,
		lastOutputAt: 1,
		reviewReason: null,
		exitCode: null,
		lastHookAt: null,
		latestHookActivity: null,
		warningMessage: null,
		latestTurnCheckpoint: null,
		previousTurnCheckpoint: null,
		...overrides,
	} as RuntimeTaskSessionSummary;
}

describe("ClineAgentChatPanel turn guard row", () => {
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
		vi.restoreAllMocks();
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

	async function renderPanel(summary: RuntimeTaskSessionSummary): Promise<void> {
		await act(async () => {
			root.render(
				<TooltipProvider>
					<ClineAgentChatPanel taskId="task-1" summary={summary} workspaceId="workspace-1" />
				</TooltipProvider>,
			);
			await Promise.resolve();
		});
	}

	function button(label: string): HTMLButtonElement | null {
		for (const candidate of Array.from(container.querySelectorAll("button"))) {
			if (candidate.textContent?.trim() === label) {
				return candidate;
			}
		}
		return null;
	}

	it("offers the confirmation for a task with an unanswered guard", async () => {
		await renderPanel(
			createSummary({
				pendingGuard: { kind: "spend", limitUsd: 4, spentUsd: 7.42, at: 5 },
			}),
		);

		expect(container.textContent).toContain("$7.42");
		expect(button("Confirm & continue")).not.toBeNull();
	});

	it("shows no guard row for a task with nothing pending", async () => {
		await renderPanel(createSummary({ pendingGuard: null }));

		expect(button("Confirm & continue")).toBeNull();
	});
});
