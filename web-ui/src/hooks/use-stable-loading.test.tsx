import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { useStableLoading } from "@/hooks/use-stable-loading";

function Harness({ isLoading, onSnapshot }: { isLoading: boolean; onSnapshot: (visible: boolean) => void }): null {
	const visible = useStableLoading(isLoading, { delayMs: 150, minVisibleMs: 300 });
	useEffect(() => {
		onSnapshot(visible);
	}, [onSnapshot, visible]);
	return null;
}

describe("useStableLoading", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		vi.useFakeTimers();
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
		vi.useRealTimers();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	async function render(isLoading: boolean, onSnapshot: (visible: boolean) => void): Promise<void> {
		await act(async () => {
			root.render(<Harness isLoading={isLoading} onSnapshot={onSnapshot} />);
			await Promise.resolve();
		});
	}

	it("never shows for a load that finishes before the delay", async () => {
		let latest: boolean | null = null;
		const snapshot = (visible: boolean) => {
			latest = visible;
		};

		await render(true, snapshot);
		await act(async () => {
			vi.advanceTimersByTime(100);
		});
		expect(latest).toBe(false);

		// Load finishes before the delay elapses: the timer must be cleared, no flash.
		await render(false, snapshot);
		await act(async () => {
			vi.advanceTimersByTime(1000);
		});
		expect(latest).toBe(false);
	});

	it("shows once loading outlasts the delay", async () => {
		let latest: boolean | null = null;
		const snapshot = (visible: boolean) => {
			latest = visible;
		};

		await render(true, snapshot);
		expect(latest).toBe(false);

		await act(async () => {
			vi.advanceTimersByTime(150);
		});
		expect(latest).toBe(true);
	});

	it("stays visible for the minimum duration even after loading ends", async () => {
		let latest: boolean | null = null;
		const snapshot = (visible: boolean) => {
			latest = visible;
		};

		await render(true, snapshot);
		await act(async () => {
			vi.advanceTimersByTime(150);
		});
		expect(latest).toBe(true);

		// Loading ends right after the indicator appeared.
		await render(false, snapshot);
		await act(async () => {
			vi.advanceTimersByTime(200);
		});
		expect(latest).toBe(true);

		await act(async () => {
			vi.advanceTimersByTime(150);
		});
		expect(latest).toBe(false);
	});
});
