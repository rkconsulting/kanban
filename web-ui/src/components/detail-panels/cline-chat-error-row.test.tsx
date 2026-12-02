import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { ClineChatErrorRow } from "@/components/detail-panels/cline-chat-error-row";

const PROVIDER_ERROR =
	'Provider "anthropic" rejected the request: {"error":{"type":"invalid_request_error","message":"max_tokens: 128000 > 8192"}}';

describe("ClineChatErrorRow", () => {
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

	function render(message: string): HTMLButtonElement {
		act(() => {
			root.render(<ClineChatErrorRow message={message} />);
		});
		const row = container.querySelector("button");
		if (!(row instanceof HTMLButtonElement)) {
			throw new Error("expected the error row to render a button");
		}
		return row;
	}

	it("starts as a single truncated line with the full text in the tooltip", () => {
		const row = render(PROVIDER_ERROR);
		const text = row.querySelector("span");

		expect(row.getAttribute("title")).toBe(PROVIDER_ERROR);
		expect(row.getAttribute("aria-expanded")).toBe("false");
		expect(text?.className).toContain("truncate");
		expect(row.textContent).toContain(PROVIDER_ERROR);
	});

	it("expands to the full message on click and collapses again", () => {
		const row = render(PROVIDER_ERROR);

		act(() => {
			row.click();
		});

		expect(row.getAttribute("aria-expanded")).toBe("true");
		expect(row.querySelector("span")?.className).toContain("whitespace-pre-wrap");

		act(() => {
			row.click();
		});

		expect(row.getAttribute("aria-expanded")).toBe("false");
		expect(row.querySelector("span")?.className).toContain("truncate");
	});

	it("applies the requested tone", () => {
		act(() => {
			root.render(<ClineChatErrorRow message="Send failed" tone="error" />);
		});
		const row = container.querySelector("button");

		expect(row?.className).toContain("text-status-red");
	});
});
