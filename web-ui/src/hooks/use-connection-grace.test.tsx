import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { type ConnectionGrace, useConnectionGrace } from "@/hooks/use-connection-grace";

function Harness({
	isDisconnected,
	onSnapshot,
}: {
	isDisconnected: boolean;
	onSnapshot: (grace: ConnectionGrace) => void;
}): null {
	const grace = useConnectionGrace(isDisconnected);
	useEffect(() => {
		onSnapshot(grace);
	}, [grace, onSnapshot]);
	return null;
}

describe("useConnectionGrace", () => {
	let container: HTMLDivElement;
	let root: Root;
	let previousActEnvironment: boolean | undefined;

	beforeEach(() => {
		previousActEnvironment = (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean })
			.IS_REACT_ACT_ENVIRONMENT;
		(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
		vi.useFakeTimers();
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => {
			root.unmount();
		});
		vi.useRealTimers();
		container.remove();
		if (previousActEnvironment === undefined) {
			delete (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT;
		} else {
			(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT =
				previousActEnvironment;
		}
	});

	it("shows nothing for a blip that reconnects before the grace window", async () => {
		let latest: ConnectionGrace = { showReconnecting: false, showBlockingFallback: false };
		const onSnapshot = (grace: ConnectionGrace) => {
			latest = grace;
		};

		await act(async () => {
			root.render(<Harness isDisconnected onSnapshot={onSnapshot} />);
		});
		act(() => {
			vi.advanceTimersByTime(200);
		});
		expect(latest.showReconnecting).toBe(false);
		expect(latest.showBlockingFallback).toBe(false);

		// Reconnect before any timer fires: nothing should have appeared.
		await act(async () => {
			root.render(<Harness isDisconnected={false} onSnapshot={onSnapshot} />);
		});
		act(() => {
			vi.advanceTimersByTime(5000);
		});
		expect(latest.showReconnecting).toBe(false);
		expect(latest.showBlockingFallback).toBe(false);
	});

	it("shows the reconnecting banner, then the blocking fallback, on a sustained outage", async () => {
		let latest: ConnectionGrace = { showReconnecting: false, showBlockingFallback: false };
		const onSnapshot = (grace: ConnectionGrace) => {
			latest = grace;
		};

		await act(async () => {
			root.render(<Harness isDisconnected onSnapshot={onSnapshot} />);
		});

		act(() => {
			vi.advanceTimersByTime(450);
		});
		expect(latest.showReconnecting).toBe(true);
		expect(latest.showBlockingFallback).toBe(false);

		act(() => {
			vi.advanceTimersByTime(2500);
		});
		expect(latest.showBlockingFallback).toBe(true);
	});

	it("clears both flags when the connection returns", async () => {
		let latest: ConnectionGrace = { showReconnecting: false, showBlockingFallback: false };
		const onSnapshot = (grace: ConnectionGrace) => {
			latest = grace;
		};

		await act(async () => {
			root.render(<Harness isDisconnected onSnapshot={onSnapshot} />);
		});
		act(() => {
			vi.advanceTimersByTime(3000);
		});
		expect(latest.showBlockingFallback).toBe(true);

		await act(async () => {
			root.render(<Harness isDisconnected={false} onSnapshot={onSnapshot} />);
		});
		expect(latest.showReconnecting).toBe(false);
		expect(latest.showBlockingFallback).toBe(false);
	});
});
