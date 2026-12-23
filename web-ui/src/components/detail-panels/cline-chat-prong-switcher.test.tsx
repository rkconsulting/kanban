import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClineChatProngSwitcher } from "@/components/detail-panels/cline-chat-prong-switcher";

describe("ClineChatProngSwitcher", () => {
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
		act(() => root.unmount());
		container.remove();
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
			previousActEnvironment;
	});

	async function renderSwitcher(overrides: Partial<Parameters<typeof ClineChatProngSwitcher>[0]> = {}) {
		await act(async () => {
			root.render(
				<ClineChatProngSwitcher
					position={2}
					total={3}
					label="Second try · branch 2"
					disabled={false}
					onPrevious={vi.fn()}
					onNext={vi.fn()}
					{...overrides}
				/>,
			);
		});
	}

	it("renders nothing while the conversation has one branch", async () => {
		await renderSwitcher({ position: 1, total: 1 });

		expect(container.querySelector('[data-testid="cline-prong-switcher"]')).toBeNull();
	});

	it("shows the position among the surviving branches", async () => {
		await renderSwitcher();

		expect(container.textContent).toContain("2 / 3");
		// The tooltip carries the prong's own number and where it forked.
		expect(container.querySelector('[title="Second try · branch 2"]')).not.toBeNull();
	});

	it("disables the chevron that would leave the list", async () => {
		const onPrevious = vi.fn();
		await renderSwitcher({ position: 1, total: 3, onPrevious });

		const previous = container.querySelector<HTMLButtonElement>('button[aria-label="Previous branch"]');
		expect(previous?.disabled).toBe(true);
		await act(async () => previous?.click());
		expect(onPrevious).not.toHaveBeenCalled();
	});

	it("refuses to switch while the agent owns the turn", async () => {
		const onNext = vi.fn();
		await renderSwitcher({ disabled: true, onNext });

		const next = container.querySelector<HTMLButtonElement>('button[aria-label="Next branch"]');
		expect(next?.disabled).toBe(true);
		expect(container.textContent).toContain("Pause the agent to switch");
	});
});
