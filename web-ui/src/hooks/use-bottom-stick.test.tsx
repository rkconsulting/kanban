import { act, type ReactElement, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { type BottomStick, useBottomStick } from "@/hooks/use-bottom-stick";

function HookHarness({ onReady }: { onReady: (stick: BottomStick) => void }): ReactElement {
	const stick = useBottomStick();
	useEffect(() => {
		onReady(stick);
	}, [onReady, stick]);
	return <div data-testid="scroller" ref={stick.scrollerRef} />;
}

/** Renders the reactive edge flags, which a `BottomStick` snapshot cannot report. */
function EdgesHarness(): ReactElement {
	const stick = useBottomStick();
	return (
		<>
			<div data-testid="scroller" ref={stick.scrollerRef} />
			<span data-testid="edges">{`${String(stick.atTop)}:${String(stick.atBottom)}`}</span>
		</>
	);
}

function mockScrollMetrics(
	element: HTMLElement,
	initialValues: { scrollHeight: number; clientHeight: number; scrollTop: number },
): { scrollTo: (scrollTop: number) => void; setScrollHeight: (value: number) => void } {
	let currentScrollHeight = initialValues.scrollHeight;
	let currentScrollTop = initialValues.scrollTop;

	Object.defineProperty(element, "scrollHeight", {
		configurable: true,
		get: () => currentScrollHeight,
	});
	Object.defineProperty(element, "clientHeight", {
		configurable: true,
		get: () => initialValues.clientHeight,
	});
	Object.defineProperty(element, "scrollTop", {
		configurable: true,
		get: () => currentScrollTop,
		set: (value: number) => {
			currentScrollTop = value;
		},
	});

	return {
		scrollTo: (scrollTop: number) => {
			currentScrollTop = scrollTop;
			element.dispatchEvent(new Event("scroll"));
		},
		setScrollHeight: (value: number) => {
			currentScrollHeight = value;
		},
	};
}

describe("useBottomStick", () => {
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

	async function renderStick(): Promise<BottomStick> {
		let stick: BottomStick | null = null;
		await act(async () => {
			root.render(
				<HookHarness
					onReady={(nextStick) => {
						stick = nextStick;
					}}
				/>,
			);
			await Promise.resolve();
		});
		if (!stick) {
			throw new Error("Expected the hook to render.");
		}
		return stick;
	}

	function getScroller(): HTMLElement {
		const scroller = container.querySelector('[data-testid="scroller"]');
		if (!(scroller instanceof HTMLElement)) {
			throw new Error("Expected the scroller element.");
		}
		return scroller;
	}

	it("starts pinned so a freshly opened transcript opens at its newest content", async () => {
		const stick = await renderStick();
		mockScrollMetrics(getScroller(), { scrollHeight: 1000, clientHeight: 400, scrollTop: 600 });

		expect(stick.isPinned()).toBe(true);
	});

	it("stays pinned when streamed content grows the transcript without scrolling", async () => {
		const stick = await renderStick();
		const metrics = mockScrollMetrics(getScroller(), { scrollHeight: 1000, clientHeight: 400, scrollTop: 600 });

		metrics.setScrollHeight(1600);

		expect(stick.isPinned()).toBe(true);
	});

	it("unpins when the user scrolls up and re-pins near the bottom", async () => {
		const stick = await renderStick();
		const metrics = mockScrollMetrics(getScroller(), { scrollHeight: 1200, clientHeight: 400, scrollTop: 800 });

		await act(async () => {
			metrics.scrollTo(200);
		});
		expect(stick.isPinned()).toBe(false);

		await act(async () => {
			metrics.scrollTo(760);
		});
		expect(stick.isPinned()).toBe(true);
	});

	it("reports the edges the jump controls follow", async () => {
		await act(async () => {
			root.render(<EdgesHarness />);
			await Promise.resolve();
		});
		const metrics = mockScrollMetrics(getScroller(), { scrollHeight: 1200, clientHeight: 400, scrollTop: 800 });
		const readEdges = () => container.querySelector('[data-testid="edges"]')?.textContent;

		await act(async () => {
			metrics.scrollTo(800);
		});
		expect(readEdges()).toBe("false:true");

		await act(async () => {
			metrics.scrollTo(300);
		});
		expect(readEdges()).toBe("false:false");

		await act(async () => {
			metrics.scrollTo(0);
		});
		expect(readEdges()).toBe("true:false");
	});

	it("re-pins on demand after a deliberate jump", async () => {
		const stick = await renderStick();
		const metrics = mockScrollMetrics(getScroller(), { scrollHeight: 1200, clientHeight: 400, scrollTop: 800 });

		await act(async () => {
			metrics.scrollTo(0);
		});
		expect(stick.isPinned()).toBe(false);

		await act(async () => {
			stick.pin();
		});
		expect(stick.isPinned()).toBe(true);
	});
});
