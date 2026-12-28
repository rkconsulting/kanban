// The permanent answer to a guard question: shown above the composer for the selected card, with a
// button that asks it. Without this row a dismissed dialog left the task locked with nothing to click.
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { TurnGuardPendingRow, type TurnGuardPendingRowProps } from "@/components/detail-panels/turn-guard-pending-row";
import type { RuntimeTaskGuardPending } from "@/runtime/types";

function spendPending(): RuntimeTaskGuardPending {
	return { kind: "spend", limitUsd: 8, spentUsd: 8.1, at: 1 };
}

function repeatPending(): RuntimeTaskGuardPending {
	return { kind: "repeat", toolName: "run_commands", detail: "npm test", repeats: 10, threshold: 10, at: 1 };
}

describe("TurnGuardPendingRow", () => {
	let container: HTMLDivElement;
	let root: Root;
	let onConfirm: ReturnType<typeof vi.fn<() => void>>;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		onConfirm = vi.fn<() => void>();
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

	function render(props: Partial<TurnGuardPendingRowProps> = {}): void {
		act(() => {
			root.render(
				<TurnGuardPendingRow pending={spendPending()} isConfirming={false} onConfirm={onConfirm} {...props} />,
			);
		});
	}

	function confirmButton(): HTMLButtonElement | null {
		return container.querySelector("button");
	}

	it("states the spend stop with both figures and offers the answer", () => {
		render();

		expect(container.textContent).toContain("$8.10");
		expect(container.textContent).toContain("$8.00");
		expect(confirmButton()?.textContent).toBe("Confirm & continue");
	});

	it("names the step that kept repeating", () => {
		render({ pending: repeatPending() });

		expect(container.textContent).toContain("10 times");
		expect(container.textContent).toContain("run_commands (npm test)");
	});

	it("hands the answer to its caller", () => {
		render();

		act(() => {
			confirmButton()?.click();
		});

		expect(onConfirm).toHaveBeenCalledTimes(1);
	});

	it("blocks a second click while the confirmation is in flight", () => {
		render({ isConfirming: true });

		expect(confirmButton()?.textContent).toBe("Confirming…");
		expect(confirmButton()?.disabled).toBe(true);
	});
});
