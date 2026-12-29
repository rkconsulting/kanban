// Focused time on the open task.
//
// The clock runs while the task's transcript viewer is on screen and the tab is visible. Window
// focus is deliberately NOT required: a user who sits on a task's transcript for an hour while a
// terminal is in front is still working on that task, and requiring OS focus is what made "I sat
// here for hours" read as 20 minutes. The gap between two viewer sessions is what the runtime
// infers as between-turn time, so a session ends when the viewer closes or the tab is hidden.
//
// The clock is tick-driven on purpose: a sleeping machine (or a throttled background tab) fires no
// ticks, and a tick whose gap exceeds the expected interval is discarded instead of credited. That
// is what makes "stop counting when the OS sleeps" fall out of the measurement itself — no idle
// detector, no wake-up handler, nothing that can book the downtime.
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
	/** The task's transcript viewer is on screen for this card. */
	enabled: boolean;
}

function createFocusSessionId(): string {
	const random = Math.random().toString(36).slice(2, 10);
	return `focus-${Date.now().toString(36)}-${random}`;
}

export function useTaskViewTracking({ workspaceId, taskId, enabled }: UseTaskViewTrackingOptions): void {
	const lastTickAtRef = useRef<number | null>(null);
	const accumulatedRef = useRef(0);
	const sessionIdRef = useRef<string | null>(null);
	const sessionStartedAtRef = useRef<number | null>(null);

	const closeSession = () => {
		sessionIdRef.current = null;
		sessionStartedAtRef.current = null;
		lastTickAtRef.current = null;
	};

	useEffect(() => {
		closeSession();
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
			return document.visibilityState === "visible";
		};

		const send = (flush: boolean) => {
			const accumulated = accumulatedRef.current;
			if (accumulated <= 0) {
				return;
			}
			accumulatedRef.current = 0;
			const sessionId = sessionIdRef.current;
			const sessionStartedAt = sessionStartedAtRef.current;
			void recordTaskViewTime(workspaceId, {
				taskId,
				deltaMs: accumulated,
				...(flush ? { flush: true } : {}),
				...(sessionId ? { sessionId } : {}),
				...(sessionStartedAt !== null ? { sessionStartedAt } : {}),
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
				closeSession();
				return;
			}
			if (previous === null) {
				return;
			}
			const delta = now - previous;
			if (delta <= 0 || delta > VIEW_TRACKING_MAX_TICK_GAP_MS) {
				// A sleep-sized gap starts a new session: the time it covers is not focused time.
				closeSession();
				return;
			}
			if (!sessionIdRef.current) {
				// First credited tick of a session: it began one tick ago.
				sessionIdRef.current = createFocusSessionId();
				sessionStartedAtRef.current = previous;
			}
			accumulatedRef.current += delta;
			if (accumulatedRef.current >= VIEW_TRACKING_SEND_INTERVAL_MS) {
				send(false);
			}
		};

		const intervalId = window.setInterval(tick, VIEW_TRACKING_TICK_MS);
		tick();

		// A hidden tab ends the session and persists what it measured so far, so the last minute is
		// not lost with the page. Window blur does NOT end it: the viewer is still open on screen.
		const handleVisibilityChange = () => {
			if (document.visibilityState === "visible") {
				lastTickAtRef.current = null;
				return;
			}
			closeSession();
			send(true);
		};
		document.addEventListener("visibilitychange", handleVisibilityChange);

		return () => {
			disposed = true;
			window.clearInterval(intervalId);
			document.removeEventListener("visibilitychange", handleVisibilityChange);
			send(true);
			closeSession();
		};
	}, [enabled, taskId, workspaceId]);
}
