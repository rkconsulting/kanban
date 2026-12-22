// The "show today's and this week's spend in the top bar" preference, in one shared snapshot.
//
// Same reason as the tok/s meter's store: the dialog's switch and the already-mounted top bar are two
// surfaces, and `react-use`'s `useLocalStorage` keeps a copy per component — a switch would look dead
// until a reload. `useSyncExternalStore` plus a `storage` listener keeps every tab in step.
import { useSyncExternalStore } from "react";

import { LocalStorageKey, readLocalStorageItem, writeLocalStorageItem } from "@/storage/local-storage-store";

/** On by default: the whole point of the readout is that spend is visible without asking for it. */
export const DEFAULT_USAGE_SPEND_PILL_ENABLED = true;

let currentEnabled: boolean | null = null;
let storageSyncInstalled = false;
const listeners = new Set<() => void>();

function readStoredEnabled(): boolean {
	const stored = readLocalStorageItem(LocalStorageKey.UsageSpendPillEnabled);
	return stored === null ? DEFAULT_USAGE_SPEND_PILL_ENABLED : stored === "true";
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
		if (event.key !== null && event.key !== LocalStorageKey.UsageSpendPillEnabled) {
			return;
		}
		applyEnabled(readStoredEnabled());
	});
}

function readSnapshot(): boolean {
	currentEnabled ??= readStoredEnabled();
	return currentEnabled;
}

export function subscribeUsageSpendPillEnabled(listener: () => void): () => void {
	installStorageSyncListener();
	listeners.add(listener);
	return () => {
		listeners.delete(listener);
	};
}

export function setUsageSpendPillEnabled(enabled: boolean): void {
	writeLocalStorageItem(LocalStorageKey.UsageSpendPillEnabled, String(enabled));
	applyEnabled(enabled);
}

export function useUsageSpendPillEnabled(): boolean {
	return useSyncExternalStore(subscribeUsageSpendPillEnabled, readSnapshot, readSnapshot);
}

/** Drops the cached snapshot and every subscriber (test seam, like the other display stores). */
export function clearUsagePillStore(): void {
	currentEnabled = null;
	listeners.clear();
}
