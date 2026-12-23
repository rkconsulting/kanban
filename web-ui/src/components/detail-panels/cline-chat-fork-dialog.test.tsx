import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ClineChatForkDialog } from "@/components/detail-panels/cline-chat-fork-dialog";

describe("ClineChatForkDialog", () => {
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

	async function renderDialog(overrides: Partial<Parameters<typeof ClineChatForkDialog>[0]> = {}) {
		const onSubmit = overrides.onSubmit ?? vi.fn();
		const onClose = overrides.onClose ?? vi.fn();
		await act(async () => {
			root.render(
				<ClineChatForkDialog
					turnText="Fix the parser"
					isSubmitting={false}
					error={null}
					onClose={onClose}
					onSubmit={onSubmit}
					{...overrides}
				/>,
			);
		});
		return { onSubmit, onClose };
	}

	it("starts from what the user typed, so a retry is an edit and not a re-type", async () => {
		await renderDialog();

		const textarea = document.body.querySelector<HTMLTextAreaElement>("textarea");
		expect(textarea?.value).toBe("Fix the parser");
	});

	it("submits the edited text", async () => {
		const { onSubmit } = await renderDialog();

		const textarea = document.body.querySelector<HTMLTextAreaElement>("textarea");
		await act(async () => {
			if (textarea) {
				// React reads `value` from the controlled prop, so drive it through the event.
				const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
				setter?.call(textarea, "Fix the parser, but keep the quotes");
				textarea.dispatchEvent(new Event("input", { bubbles: true }));
			}
		});
		await act(async () => {
			document.body.querySelector<HTMLButtonElement>("button[type=submit]")?.click();
		});

		expect(onSubmit).toHaveBeenCalledWith("Fix the parser, but keep the quotes");
	});

	it("allows an empty message, which forks the branch point itself", async () => {
		const { onSubmit } = await renderDialog({ turnText: "" });

		await act(async () => {
			document.body.querySelector<HTMLButtonElement>("button[type=submit]")?.click();
		});

		expect(onSubmit).toHaveBeenCalledWith("");
	});

	it("reports why the runtime refused instead of closing", async () => {
		const { onClose } = await renderDialog({ error: "The agent is still working on this task. Pause it first." });

		expect(document.body.textContent).toContain("Pause it first");
		expect(onClose).not.toHaveBeenCalled();
	});
});
