import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { ClineMarkdownContent } from "@/components/detail-panels/cline-markdown-content";

describe("ClineMarkdownContent code blocks", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;
	let writeText: Mock<(value: string) => Promise<void>>;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		writeText = vi.fn<(value: string) => Promise<void>>(async () => {});
		Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		Reflect.deleteProperty(navigator, "clipboard");
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	async function renderMarkdown(content: string): Promise<void> {
		await act(async () => {
			root.render(<ClineMarkdownContent content={content} />);
		});
	}

	function getCopyButton(): HTMLButtonElement | null {
		return container.querySelector<HTMLButtonElement>('button[aria-label="Copy code"]');
	}

	it("renders one scroller per fenced block and copies its source", async () => {
		await renderMarkdown("```ts\nconst answer = 42;\n```");

		expect(container.querySelectorAll("pre")).toHaveLength(1);
		const copyButton = getCopyButton();
		expect(copyButton).not.toBeNull();

		await act(async () => {
			copyButton?.click();
		});
		expect(writeText).toHaveBeenCalledWith("const answer = 42;");
	});

	it("styles the copy control as a plain icon button, not a bordered chip", async () => {
		await renderMarkdown("```ts\nconst answer = 42;\n```");

		const className = getCopyButton()?.className ?? "";
		expect(className).toMatch(/(^|\s)border-transparent(\s|$)/);
		expect(className).not.toContain("border-border-bright");
		expect(className).not.toMatch(/(^|\s)bg-surface-3(\s|$)/);
	});

	it("highlights a language it ships a grammar for", async () => {
		await renderMarkdown("```ts\nconst answer = 42;\n```");

		expect(container.querySelector("code.language-typescript")).not.toBeNull();
	});

	it("still offers a copy button for an untagged fence", async () => {
		await renderMarkdown("```\nplain text\n```");

		const copyButton = getCopyButton();
		expect(copyButton).not.toBeNull();

		await act(async () => {
			copyButton?.click();
		});
		expect(writeText).toHaveBeenCalledWith("plain text");
	});

	it("leaves inline code without a copy button", async () => {
		await renderMarkdown("Run `npm run build` before committing.");

		expect(container.querySelector("code")).not.toBeNull();
		expect(getCopyButton()).toBeNull();
	});
});
