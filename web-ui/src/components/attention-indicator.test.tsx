import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AttentionIndicator } from "@/components/attention-indicator";
import type { TaskAttentionItem } from "@/utils/cross-project-attention";

// Radix's floating-ui positioning observes its trigger; jsdom has no ResizeObserver.
if (typeof globalThis.ResizeObserver !== "function") {
	class TestResizeObserver {
		observe(): void {}
		unobserve(): void {}
		disconnect(): void {}
	}
	Object.defineProperty(globalThis, "ResizeObserver", {
		writable: true,
		configurable: true,
		value: TestResizeObserver,
	});
}

function createItem(overrides: Partial<TaskAttentionItem> = {}): TaskAttentionItem {
	return {
		id: "workspace-b:task-b:guard",
		kind: "guard",
		workspaceId: "workspace-b",
		projectName: "Beta",
		taskId: "task-b",
		taskTitle: null,
		message: "Spend limit reached — spent $7.42 of $4.00",
		at: 10,
		...overrides,
	};
}

type ActEnvironment = typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean };

describe("AttentionIndicator", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT;
		(globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		if (previousActEnvironment === undefined) {
			delete (globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as ActEnvironment).IS_REACT_ACT_ENVIRONMENT = previousActEnvironment;
		}
	});

	it("renders nothing when no project needs attention", () => {
		act(() => root.render(<AttentionIndicator items={[]} onOpenItem={() => {}} />));

		expect(container.querySelector('[data-testid="attention-indicator"]')).toBeNull();
	});

	it("counts the items it carries", () => {
		act(() =>
			root.render(
				<AttentionIndicator
					items={[createItem(), createItem({ id: "workspace-a:task-a:failed", kind: "failed", taskId: "task-a" })]}
					onOpenItem={() => {}}
				/>,
			),
		);

		const trigger = container.querySelector('[data-testid="attention-indicator"]');
		expect(trigger?.getAttribute("aria-label")).toBe("2 tasks need attention");
	});

	it("lists a waiting guard and opens its task", () => {
		const onOpenItem = vi.fn();
		act(() => root.render(<AttentionIndicator items={[createItem()]} onOpenItem={onOpenItem} />));

		const trigger = container.querySelector('[data-testid="attention-indicator"]');
		act(() => {
			trigger?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});

		const row = document.querySelector('[data-testid="attention-item"]');
		expect(row?.textContent).toContain("Beta");
		expect(row?.textContent).toContain("Spend limit reached");
		act(() => {
			row?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});

		expect(onOpenItem).toHaveBeenCalledWith(
			expect.objectContaining({ taskId: "task-b", workspaceId: "workspace-b" }),
		);
	});
});
