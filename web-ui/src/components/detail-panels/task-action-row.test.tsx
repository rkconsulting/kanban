import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TASK_KNOWLEDGE_ACTION_LABELS } from "@/agent-actions/task-knowledge-prompts";
import { TaskActionRow } from "@/components/detail-panels/task-action-row";
import { TooltipProvider } from "@/components/ui/tooltip";
import { TASK_FEATURE_BRANCH_ACTION_LABEL } from "@/git-actions/task-git-action-labels";

function findButton(container: HTMLElement, label: string): HTMLButtonElement | undefined {
	return Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === label) as
		| HTMLButtonElement
		| undefined;
}

function buttonLabels(container: HTMLElement): string[] {
	return Array.from(container.querySelectorAll("button")).map((button) => button.textContent?.trim() ?? "");
}

function hasClass(button: HTMLButtonElement | undefined, className: string): boolean {
	return button?.className.split(/\s+/).includes(className) ?? false;
}

describe("TaskActionRow", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(async () => {
		await act(async () => {
			root.unmount();
		});
		container.remove();
		(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
	});

	async function renderRow(props: {
		onOpenFeatureBranch?: () => void;
		isFeatureBranchLoading?: boolean;
		promptActionsDisabled?: boolean;
	}): Promise<void> {
		await act(async () => {
			root.render(
				<TooltipProvider>
					<TaskActionRow
						onMoveToTrash={() => {}}
						{...(props.onOpenFeatureBranch ? { onOpenFeatureBranch: props.onOpenFeatureBranch } : {})}
						{...(props.isFeatureBranchLoading === undefined
							? {}
							: { isFeatureBranchLoading: props.isFeatureBranchLoading })}
						{...(props.promptActionsDisabled === undefined
							? {}
							: { promptActionsDisabled: props.promptActionsDisabled })}
					/>
				</TooltipProvider>,
			);
		});
	}

	it("offers the feature branch action between Commit + Push and Open PR", async () => {
		await renderRow({ onOpenFeatureBranch: () => {} });

		const labels = buttonLabels(container);
		expect(labels.indexOf(TASK_FEATURE_BRANCH_ACTION_LABEL)).toBeGreaterThan(labels.indexOf("Commit + Push"));
		expect(labels.indexOf(TASK_FEATURE_BRANCH_ACTION_LABEL)).toBeLessThan(labels.indexOf("Open PR"));
	});

	it("sends the feature branch prompt when clicked", async () => {
		const onOpenFeatureBranch = vi.fn();
		await renderRow({ onOpenFeatureBranch });

		const button = findButton(container, TASK_FEATURE_BRANCH_ACTION_LABEL);
		expect(button).toBeInstanceOf(HTMLButtonElement);
		expect(button?.disabled).toBe(false);

		await act(async () => {
			button?.click();
		});
		expect(onOpenFeatureBranch).toHaveBeenCalledTimes(1);
	});

	it("is disabled when no feature handler is wired", async () => {
		await renderRow({});

		expect(findButton(container, TASK_FEATURE_BRANCH_ACTION_LABEL)?.disabled).toBe(true);
	});

	it("is disabled while the agent owns the turn", async () => {
		await renderRow({ onOpenFeatureBranch: () => {}, promptActionsDisabled: true });

		expect(findButton(container, TASK_FEATURE_BRANCH_ACTION_LABEL)?.disabled).toBe(true);
	});

	it("no longer offers a Resume Session button", async () => {
		await renderRow({ onOpenFeatureBranch: () => {} });

		expect(findButton(container, "Resume Session")).toBeUndefined();
	});

	it("tints the feature branch action like the git actions, not the knowledge actions", async () => {
		await renderRow({ onOpenFeatureBranch: () => {} });

		const featureBranch = findButton(container, TASK_FEATURE_BRANCH_ACTION_LABEL);
		expect(hasClass(featureBranch, "text-accent")).toBe(true);
		expect(hasClass(featureBranch, "bg-accent/10")).toBe(true);
		expect(hasClass(findButton(container, TASK_KNOWLEDGE_ACTION_LABELS.project_memory), "text-accent")).toBe(false);
		expect(hasClass(findButton(container, TASK_KNOWLEDGE_ACTION_LABELS.cline_rules), "text-accent")).toBe(false);
	});
});
