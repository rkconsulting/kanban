// Debounces a loading indicator so it never flickers.
// The indicator only appears if loading outlasts `delayMs` (a fast load shows nothing at all),
// and once it is visible it stays up for at least `minVisibleMs` (a load that finishes right
// after appearing cannot flash it for a frame and then drop it).
import { useEffect, useRef, useState } from "react";

const DEFAULT_DELAY_MS = 150;
const DEFAULT_MIN_VISIBLE_MS = 300;

export interface UseStableLoadingOptions {
	/** How long loading must persist before the indicator is allowed to show. */
	delayMs?: number;
	/** Once shown, how long the indicator stays visible even if loading already ended. */
	minVisibleMs?: number;
}

export function useStableLoading(isLoading: boolean, options?: UseStableLoadingOptions): boolean {
	const delayMs = options?.delayMs ?? DEFAULT_DELAY_MS;
	const minVisibleMs = options?.minVisibleMs ?? DEFAULT_MIN_VISIBLE_MS;
	const [isVisible, setIsVisible] = useState(false);
	const visibleSinceRef = useRef<number | null>(null);

	useEffect(() => {
		if (isLoading && !isVisible) {
			const timer = setTimeout(() => {
				visibleSinceRef.current = Date.now();
				setIsVisible(true);
			}, delayMs);
			return () => clearTimeout(timer);
		}
		if (!isLoading && isVisible) {
			const shownAt = visibleSinceRef.current ?? Date.now();
			const remaining = Math.max(0, minVisibleMs - (Date.now() - shownAt));
			const timer = setTimeout(() => {
				visibleSinceRef.current = null;
				setIsVisible(false);
			}, remaining);
			return () => clearTimeout(timer);
		}
		return undefined;
	}, [delayMs, isLoading, isVisible, minVisibleMs]);

	return isVisible;
}
