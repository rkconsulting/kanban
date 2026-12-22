import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TurnGuardDialog, type TurnGuardDialogProps } from "@/components/turn-guard-dialog";
import type { RuntimeTaskGuardPending } from "@/runtime/types";

function spendPending(overrides: Partial<RuntimeTaskGuardPending> = {}): RuntimeTaskGuardPending {
	return { kind: "spend", limitUsd: 4, spentUsd: 7.42, at: 1, ...overrides } as RuntimeTaskGuardPending;
}

function repeatPending(): RuntimeTaskGuardPending {
	return {
		kind: "repeat",
		toolName: "editor",
		detail: "README.md",
		repeats: 5,
		threshold: 5,
		at: 1,
	};
}

describe("TurnGuardDialog", () => {
	let container: HTMLDivElement;
	let root: Root;
	let onConfirm: ReturnType<typeof vi.fn<() => void>>;
	let onDismiss: ReturnType<typeof vi.fn<() => void>>;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		onConfirm = vi.fn<() => void>();
		onDismiss = vi.fn<() => void>();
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

	function render(props: Partial<TurnGuardDialogProps> = {}): void {
		act(() => {
			root.render(
				<TurnGuardDialog
					pending={spendPending()}
					taskTitle="Fix the refund flow"
					isConfirming={false}
					onConfirm={onConfirm}
					onDismiss={onDismiss}
					{...props}
				/>,
			);
		});
	}

	function button(label: string): HTMLButtonElement | null {
		for (const candidate of Array.from(document.body.querySelectorAll("button"))) {
			if (candidate.textContent?.trim() === label) {
				return candidate;
			}
		}
		return null;
	}

	it("stays closed without a pending question", () => {
		render({ pending: null });

		expect(document.body.querySelector("[role=dialog]")).toBeNull();
	});

	it("quotes the task's spend and the allowance it reached", () => {
		render();

		const dialog = document.body.querySelector("[role=dialog]");
		expect(dialog).not.toBeNull();
		expect(dialog?.textContent).toContain("Fix the refund flow");
		// Both figures, because "spent $7.42" alone does not say what had been approved.
		expect(dialog?.textContent).toContain("$7.42");
		expect(dialog?.textContent).toContain("$4.00");
	});

	it("names the step that kept repeating", () => {
		render({ pending: repeatPending() });

		const dialog = document.body.querySelector("[role=dialog]");
		expect(dialog?.textContent).toContain("5 times");
		expect(dialog?.textContent).toContain("editor (README.md)");
	});

	it("hands the answer to its caller", () => {
		render();

		act(() => {
			button("Confirm & continue")?.click();
		});
		act(() => {
			button("Stop here")?.click();
		});

		expect(onConfirm).toHaveBeenCalledTimes(1);
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});

	it("blocks both answers while the confirmation is in flight", () => {
		render({ isConfirming: true });

		// The label states what is happening; a second click must not queue another confirmation.
		expect(button("Confirming…")?.disabled).toBe(true);
		expect(button("Stop here")?.disabled).toBe(true);
	});
});
