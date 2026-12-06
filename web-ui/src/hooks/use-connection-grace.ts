import { useEffect, useState } from "react";

// A brief socket blip is normal around sleep/wake and a Wi-Fi hand-off. Replacing the whole
// workspace with the blocking "Disconnected from Cline" screen on the very first close destroyed
// the composer draft and the live chat transcript — both of which exist only in memory. Keep the
// workspace mounted and show a small "Reconnecting…" banner instead, and only swap in the blocking
// fallback once the outage has clearly outlasted a reconnect attempt.
const DEFAULT_RECONNECTING_DELAY_MS = 400;
const DEFAULT_BLOCKING_DELAY_MS = 2500;

export interface ConnectionGraceOptions {
	/** How long a disconnect must last before the "Reconnecting…" banner appears. */
	reconnectingDelayMs?: number;
	/** How long a disconnect must last before the blocking fallback replaces the app. */
	blockingDelayMs?: number;
}

export interface ConnectionGrace {
	/** Show the lightweight "Reconnecting…" banner over the still-mounted workspace. */
	showReconnecting: boolean;
	/** Swap in the blocking fallback (a sustained outage, not a blip). */
	showBlockingFallback: boolean;
}

export function useConnectionGrace(isDisconnected: boolean, options: ConnectionGraceOptions = {}): ConnectionGrace {
	const reconnectingDelayMs = options.reconnectingDelayMs ?? DEFAULT_RECONNECTING_DELAY_MS;
	const blockingDelayMs = options.blockingDelayMs ?? DEFAULT_BLOCKING_DELAY_MS;
	const [showReconnecting, setShowReconnecting] = useState(false);
	const [showBlockingFallback, setShowBlockingFallback] = useState(false);

	useEffect(() => {
		if (!isDisconnected) {
			setShowReconnecting(false);
			setShowBlockingFallback(false);
			return;
		}
		const reconnectingTimer = window.setTimeout(() => setShowReconnecting(true), reconnectingDelayMs);
		const blockingTimer = window.setTimeout(() => setShowBlockingFallback(true), blockingDelayMs);
		return () => {
			window.clearTimeout(reconnectingTimer);
			window.clearTimeout(blockingTimer);
		};
	}, [blockingDelayMs, isDisconnected, reconnectingDelayMs]);

	return { showReconnecting, showBlockingFallback };
}
