import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { CopyButton } from "@/components/ui/copy-button";

describe("CopyButton", () => {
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
		Reflect.deleteProperty(document, "execCommand");
		vi.useRealTimers();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	const getButton = (): HTMLButtonElement | null => container.querySelector("button");

	async function renderButton(text: string): Promise<void> {
		await act(async () => {
			root.render(<CopyButton text={text} label="Copy response" />);
		});
	}

	it("copies the text and shows the copied feedback", async () => {
		await renderButton("const answer = 42;");
		expect(getButton()?.getAttribute("aria-label")).toBe("Copy response");

		await act(async () => {
			getButton()?.click();
		});

		expect(writeText).toHaveBeenCalledWith("const answer = 42;");
		expect(getButton()?.getAttribute("aria-label")).toBe("Copied");
	});

	it("restores the label after the feedback window", async () => {
		vi.useFakeTimers();
		await renderButton("const answer = 42;");

		await act(async () => {
			getButton()?.click();
		});
		expect(getButton()?.getAttribute("aria-label")).toBe("Copied");

		await act(async () => {
			vi.advanceTimersByTime(2000);
		});
		expect(getButton()?.getAttribute("aria-label")).toBe("Copy response");
	});

	it("falls back to execCommand when the Clipboard API is unavailable", async () => {
		Reflect.deleteProperty(navigator, "clipboard");
		const execCommand = vi.fn(() => true);
		Object.defineProperty(document, "execCommand", { configurable: true, value: execCommand });
		await renderButton("const answer = 42;");

		await act(async () => {
			getButton()?.click();
		});

		expect(execCommand).toHaveBeenCalledWith("copy");
		expect(getButton()?.getAttribute("aria-label")).toBe("Copied");
	});

	it("stays disabled while there is nothing to copy", async () => {
		await renderButton("   ");

		expect(getButton()?.disabled).toBe(true);
	});
});
