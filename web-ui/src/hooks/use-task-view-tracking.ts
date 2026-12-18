// Focused time on the open task.
//
// The clock is tick-driven on purpose: a sleeping machine (or a throttled background tab) fires no
// ticks, and a tick whose gap exceeds the expected interval is discarded instead of credited. That
// is what makes "stop counting when the OS sleeps" fall out of the measurement itself — no idle
// detector, no wake-up handler, nothing that can book the downtime.
//
// Counting requires a selected card, a visible document and a focused window, so settings, in-app
// git actions, the changes pane and the terminal tab all count while they are over the detail view,
// and a tab switch or a defocused browser counts nothing.
import { useEffect, useRef } from "react";

import { recordTaskViewTime } from "@/runtime/time-tracking-query";

/** How often the clock is sampled. */
export const VIEW_TRACKING_TICK_MS = 15_000;
/** A gap this much larger than a tick is a sleep/throttle artefact, not focused time. */
export const VIEW_TRACKING_MAX_TICK_GAP_MS = 2 * VIEW_TRACKING_TICK_MS;
/** How much focused time may accumulate before it is sent to the runtime. */
export const VIEW_TRACKING_SEND_INTERVAL_MS = 60_000;

export interface UseTaskViewTrackingOptions {
	workspaceId: string | null;
	/** The open card, or null when the board is showing. */
	taskId: string | null;
	enabled: boolean;
}

export function useTaskViewTracking({ workspaceId, taskId, enabled }: UseTaskViewTrackingOptions): void {
	const lastTickAtRef = useRef<number | null>(null);
	const accumulatedRef = useRef(0);

	useEffect(() => {
		lastTickAtRef.current = null;
		accumulatedRef.current = 0;
	}, [taskId]);

	useEffect(() => {
		if (!enabled || !taskId) {
			return;
		}
		let disposed = false;

		const canCount = (): boolean => {
			if (typeof document === "undefined") {
				return false;
			}
			if (document.visibilityState !== "visible") {
				return false;
			}
			return typeof document.hasFocus !== "function" || document.hasFocus();
		};

		const send = (flush: boolean) => {
			const accumulated = accumulatedRef.current;
			if (accumulated <= 0) {
				return;
			}
			accumulatedRef.current = 0;
			void recordTaskViewTime(workspaceId, {
				taskId,
				deltaMs: accumulated,
				...(flush ? { flush: true } : {}),
			}).catch(() => {
				// Best effort: a lost heartbeat costs a minute, never the task's state.
			});
		};

		const tick = () => {
			if (disposed) {
				return;
			}
			const now = Date.now();
			const previous = lastTickAtRef.current;
			lastTickAtRef.current = now;
			if (!canCount()) {
				return;
			}
			if (previous !== null) {
				const delta = now - previous;
				if (delta > 0 && delta <= VIEW_TRACKING_MAX_TICK_GAP_MS) {
					accumulatedRef.current += delta;
				}
			}
			if (accumulatedRef.current >= VIEW_TRACKING_SEND_INTERVAL_MS) {
				send(false);
			}
		};

		const intervalId = window.setInterval(tick, VIEW_TRACKING_TICK_MS);
		tick();

		// A tab switch or a defocused browser stops the clock and persists what it measured so far,
		// so the last minute is not lost with the page.
		const handleInterruption = () => {
			lastTickAtRef.current = null;
			send(true);
		};
		document.addEventListener("visibilitychange", handleInterruption);
		window.addEventListener("blur", handleInterruption);

		return () => {
			disposed = true;
			window.clearInterval(intervalId);
			document.removeEventListener("visibilitychange", handleInterruption);
			window.removeEventListener("blur", handleInterruption);
			handleInterruption();
		};
	}, [enabled, taskId, workspaceId]);
}
