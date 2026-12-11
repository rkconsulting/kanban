// The "show output tokens/sec" display preference, in one shared snapshot.
//
// Two surfaces disagree about it: Settings → Appearance writes it, and the composer's footer reads
// it while it is already mounted. `react-use`'s `useLocalStorage` keeps a copy per component and
// never tells the others, so a switch would look dead until a reload — the same failure auto-continue
// settings had. This store is the single source: `useSyncExternalStore` for readers, one writer, and
// a `storage` listener so a second browser tab keeps up with the first.
import { useSyncExternalStore } from "react";
import { LocalStorageKey, readLocalStorageItem, writeLocalStorageItem } from "@/storage/local-storage-store";

/** Off by default: a new number in the composer is opt-in, not something to discover by surprise. */
export const DEFAULT_OUTPUT_RATE_METER_ENABLED = false;

let currentEnabled: boolean | null = null;
let storageSyncInstalled = false;
const listeners = new Set<() => void>();

function readStoredEnabled(): boolean {
	const stored = readLocalStorageItem(LocalStorageKey.OutputRateMeterEnabled);
	return stored === null ? DEFAULT_OUTPUT_RATE_METER_ENABLED : stored === "true";
}

function notify(): void {
	for (const listener of listeners) {
		listener();
	}
}

function applyEnabled(enabled: boolean): void {
	if (currentEnabled === enabled) {
		return;
	}
	currentEnabled = enabled;
	notify();
}

function installStorageSyncListener(): void {
	if (storageSyncInstalled || typeof window === "undefined") {
		return;
	}
	storageSyncInstalled = true;
	window.addEventListener("storage", (event) => {
		if (event.key !== null && event.key !== LocalStorageKey.OutputRateMeterEnabled) {
			return;
		}
		applyEnabled(readStoredEnabled());
	});
}

function readSnapshot(): boolean {
	currentEnabled ??= readStoredEnabled();
	return currentEnabled;
}

export function subscribeOutputRateMeterEnabled(listener: () => void): () => void {
	installStorageSyncListener();
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

/** Synchronous read for callers that only need the current value once (a settings dialog draft). */
export function readOutputRateMeterEnabled(): boolean {
	return readSnapshot();
}

export function setOutputRateMeterEnabled(enabled: boolean): void {
	writeLocalStorageItem(LocalStorageKey.OutputRateMeterEnabled, String(enabled));
	applyEnabled(enabled);
}

export function useOutputRateMeterEnabled(): boolean {
	return useSyncExternalStore(subscribeOutputRateMeterEnabled, readSnapshot, readSnapshot);
}

/** Drops the cached snapshot and every subscriber (test seam, like the auto-continue store's). */
export function clearOutputRateMeterStore(): void {
	currentEnabled = null;
	listeners.clear();
}
