// Covers the virtualized transcript the browser actually renders: the plain fallback
// is exercised through ClineAgentChatPanel. jsdom has no ResizeObserver, so the list
// only takes the react-virtuoso branch once one is stubbed in.
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

import { ClineChatMessageList } from "@/components/detail-panels/cline-chat-message-list";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";

class StubResizeObserver {
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}

const MESSAGES: ClineChatMessage[] = [
	{ id: "msg-1", role: "assistant", content: "First reply", createdAt: 1 },
	{ id: "msg-2", role: "assistant", content: "Second reply", createdAt: 2 },
];

function mockScrollGeometry(
	element: HTMLElement,
	geometry: { scrollHeight: number; viewportHeight: number; scrollTop: number },
): void {
	Object.defineProperty(element, "scrollHeight", { configurable: true, get: () => geometry.scrollHeight });
	Object.defineProperty(element, "clientHeight", { configurable: true, get: () => geometry.viewportHeight });
	Object.defineProperty(element, "offsetHeight", { configurable: true, get: () => geometry.viewportHeight });
	Object.defineProperty(element, "scrollTop", {
		configurable: true,
		get: () => geometry.scrollTop,
		set: (value: number) => {
			geometry.scrollTop = value;
		},
	});
}

describe("ClineChatMessageList (virtualized)", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;
	let scrollToSpy: Mock<(options: ScrollToOptions) => void>;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		Object.defineProperty(globalThis, "ResizeObserver", {
			configurable: true,
			writable: true,
			value: StubResizeObserver,
		});
		scrollToSpy = vi.fn<(options: ScrollToOptions) => void>();
		Object.defineProperty(HTMLElement.prototype, "scrollTo", {
			configurable: true,
			writable: true,
			value: scrollToSpy,
		});
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		container.remove();
		Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
		Reflect.deleteProperty(globalThis, "ResizeObserver");
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	function getScroller(): HTMLElement {
		const scroller = container.querySelector('[data-testid="virtuoso-scroller"]');
		if (!(scroller instanceof HTMLElement)) {
			throw new Error("Expected the virtuoso scroller.");
		}
		return scroller;
	}

	async function renderList(messages: ClineChatMessage[], footer: ReactNode = null): Promise<void> {
		await act(async () => {
			root.render(<ClineChatMessageList messages={messages} scrollKey="progress:false" footer={footer} />);
			await Promise.resolve();
		});
	}

	it("keeps the horizontal padding on the message row, not on the virtuoso scroller", async () => {
		await renderList(MESSAGES);

		// Virtuoso lays its rows out in an absolutely positioned list that resolves `width: 100%`
		// against the scroller's *padding* box, so a `px-*` on the scroller made every `w-full`
		// block (the land widget, whose border made it visible) 16px wider than the transcript and
		// clipped at its right edge. Measured in Chrome: 470px row inside a 454px content box.
		const scroller = getScroller();
		expect(scroller.className).toContain("overflow-x-hidden");
		expect(scroller.className).not.toMatch(/(^|\s)px-/);
		// The padding has to live somewhere, and the layout itself can only be checked in a real
		// browser (jsdom renders no rows): it is asserted by the patched row class in the source.
	});

	it("renders the footer below the scroller so the transcript ends at its true bottom", async () => {
		await renderList(MESSAGES, <div>Replying…</div>);

		const scroller = getScroller();
		expect(scroller.textContent).not.toContain("Replying…");
		expect(container.textContent).toContain("Replying…");
	});

	it("omits the footer band entirely when there is nothing to show", async () => {
		await renderList(MESSAGES);

		// The band owns no vertical padding of its own, so an empty one would be dead space
		// between the transcript and the composer.
		expect(container.querySelector('[data-testid="cline-chat-footer"]')).toBeNull();
	});

	it("keeps the footer wrapper free of vertical padding", async () => {
		await renderList(MESSAGES, <div>Replying…</div>);

		const footer = container.querySelector('[data-testid="cline-chat-footer"]');
		expect(footer).toBeInstanceOf(HTMLDivElement);
		// The composer block below supplies the gap; a padding here was what doubled it.
		expect(footer?.className).not.toMatch(/(^|\s)p[yt]-/);
	});

	it("renders the loading placeholder instead of the transcript while loading", async () => {
		await act(async () => {
			root.render(<ClineChatMessageList messages={[]} scrollKey="progress:false" loading />);
			await Promise.resolve();
		});

		expect(container.textContent).toContain("Loading transcript…");
		expect(container.textContent).toContain("Fetching this task's conversation history");
		expect(container.querySelector('[data-testid="virtuoso-scroller"]')).toBeNull();
		expect(container.querySelector('button[aria-label="Scroll to top"]')).toBeNull();
		// Nothing is scrolled while the placeholder is up, so it gets no edge fades either.
		expect(container.querySelector('[data-testid="transcript-edge-fade-top"]')).toBeNull();
		expect(container.querySelector('[data-testid="transcript-edge-fade-bottom"]')).toBeNull();
	});

	it("offers jump-to-top and jump-to-bottom controls once scrolled away from an edge", async () => {
		await renderList(MESSAGES);
		const scroller = getScroller();
		mockScrollGeometry(scroller, { scrollHeight: 1000, viewportHeight: 400, scrollTop: 300 });
		await act(async () => {
			scroller.dispatchEvent(new Event("scroll"));
		});

		const toTop = container.querySelector<HTMLButtonElement>('button[aria-label="Scroll to top"]');
		const toBottom = container.querySelector<HTMLButtonElement>('button[aria-label="Scroll to bottom"]');
		expect(toTop).not.toBeNull();
		expect(toBottom).not.toBeNull();
		// Outside the scroller: an overlay inside it would scroll away with the transcript.
		expect(scroller.contains(toTop)).toBe(false);

		scrollToSpy.mockClear();
		await act(async () => {
			toTop?.click();
		});
		expect(scrollToSpy.mock.calls.some(([options]) => options?.top === 0)).toBe(true);

		await act(async () => {
			toBottom?.click();
		});
		expect(scrollToSpy.mock.calls.at(-1)?.[0]?.top).toBeGreaterThanOrEqual(600);
	});

	it("shows only the way back that the transcript still needs", async () => {
		await renderList(MESSAGES);
		const scroller = getScroller();

		mockScrollGeometry(scroller, { scrollHeight: 1000, viewportHeight: 400, scrollTop: 580 });
		await act(async () => {
			scroller.dispatchEvent(new Event("scroll"));
		});
		expect(container.querySelector('button[aria-label="Scroll to top"]')).not.toBeNull();
		expect(container.querySelector('button[aria-label="Scroll to bottom"]')).toBeNull();

		mockScrollGeometry(scroller, { scrollHeight: 1000, viewportHeight: 400, scrollTop: 0 });
		await act(async () => {
			scroller.dispatchEvent(new Event("scroll"));
		});
		expect(container.querySelector('button[aria-label="Scroll to top"]')).toBeNull();
		expect(container.querySelector('button[aria-label="Scroll to bottom"]')).not.toBeNull();
	});

	it("fades each transcript edge only while content is hidden past it", async () => {
		await renderList(MESSAGES);
		const scroller = getScroller();
		const fadeTop = () => container.querySelector('[data-testid="transcript-edge-fade-top"]');
		const fadeBottom = () => container.querySelector('[data-testid="transcript-edge-fade-bottom"]');
		const scrollTo = async (scrollTop: number, geometry: { scrollHeight: number; viewportHeight: number }) => {
			mockScrollGeometry(scroller, { ...geometry, scrollTop });
			await act(async () => {
				scroller.dispatchEvent(new Event("scroll"));
			});
		};

		// A transcript that fits its viewport hides nothing at either edge.
		await scrollTo(0, { scrollHeight: 400, viewportHeight: 400 });
		expect(fadeTop()).toBeNull();
		expect(fadeBottom()).toBeNull();

		// Scrolled into the middle: both edges hide content.
		await scrollTo(300, { scrollHeight: 1000, viewportHeight: 400 });
		const top = fadeTop();
		expect(top).not.toBeNull();
		expect(fadeBottom()).not.toBeNull();
		// Outside the scroller (an overlay inside it would scroll away with the content it fades),
		// click-through and hidden from assistive tech.
		expect(scroller.contains(top)).toBe(false);
		expect(top?.className).toContain("pointer-events-none");
		expect(top?.getAttribute("aria-hidden")).toBe("true");

		// At either end only the opposite edge still hides content.
		await scrollTo(0, { scrollHeight: 1000, viewportHeight: 400 });
		expect(fadeTop()).toBeNull();
		expect(fadeBottom()).not.toBeNull();

		await scrollTo(600, { scrollHeight: 1000, viewportHeight: 400 });
		expect(fadeTop()).not.toBeNull();
		expect(fadeBottom()).toBeNull();
	});

	it("re-measures the fades when content arrives without a scroll event", async () => {
		await renderList(MESSAGES);
		// The virtualized list grows and settles its content without emitting a scroll event, so the
		// readout has to follow the content too.
		mockScrollGeometry(getScroller(), { scrollHeight: 1000, viewportHeight: 400, scrollTop: 0 });

		await renderList([...MESSAGES, { id: "msg-3", role: "assistant", content: "Third reply", createdAt: 3 }]);

		expect(container.querySelector('[data-testid="transcript-edge-fade-bottom"]')).not.toBeNull();
		expect(container.querySelector('[data-testid="transcript-edge-fade-top"]')).toBeNull();
	});

	it("jumps the plain fallback scroller to either end", async () => {
		Reflect.deleteProperty(globalThis, "ResizeObserver");
		await renderList(MESSAGES);
		const scroller = container.querySelector<HTMLElement>("div.overflow-y-auto");
		if (!scroller) {
			throw new Error("Expected the plain scroller.");
		}
		mockScrollGeometry(scroller, { scrollHeight: 1000, viewportHeight: 400, scrollTop: 300 });
		await act(async () => {
			scroller.dispatchEvent(new Event("scroll"));
		});

		await act(async () => {
			container.querySelector<HTMLButtonElement>('button[aria-label="Scroll to top"]')?.click();
		});
		expect(scroller.scrollTop).toBe(0);

		await act(async () => {
			scroller.dispatchEvent(new Event("scroll"));
		});
		await act(async () => {
			container.querySelector<HTMLButtonElement>('button[aria-label="Scroll to bottom"]')?.click();
		});
		expect(scroller.scrollTop).toBe(1000);
	});

	it("scrolls the scroller to its true end when streamed content arrives", async () => {
		await renderList(MESSAGES);
		// Just above the bottom, i.e. still pinned within the stick threshold.
		mockScrollGeometry(getScroller(), { scrollHeight: 1000, viewportHeight: 400, scrollTop: 590 });
		scrollToSpy.mockClear();

		await renderList([...MESSAGES, { id: "msg-3", role: "assistant", content: "Third reply", createdAt: 3 }]);

		// jsdom reports a zero-height viewport, so the end the scroller is asked for is
		// its full scroll height rather than scrollHeight - clientHeight.
		const lastScroll = scrollToSpy.mock.calls.at(-1);
		expect(lastScroll?.[0]?.top).toBeGreaterThanOrEqual(600);
	});
});
