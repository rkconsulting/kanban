// One cached snapshot of the auto-continue settings per project.
//
// The settings are read by two independent surfaces — the board (which only needs `enabled`) and
// the Settings section (which edits them). With per-hook `useState` each held its own copy, so
// enabling the feature in Settings did not reach the running board until a reload. Every surface
// now subscribes to the same snapshot, and a save updates all of them.

import {
	type AutoContinueSettingsPatch,
	type AutoContinueSettingsView,
	fetchAutoContinueSettings,
	saveAutoContinueSettings,
} from "@/runtime/auto-continue-query";

export interface AutoContinueSettingsEntry {
	settings: AutoContinueSettingsView | null;
	isSaving: boolean;
}

const EMPTY_ENTRY: AutoContinueSettingsEntry = { settings: null, isSaving: false };
const entries = new Map<string, AutoContinueSettingsEntry>();
const listeners = new Map<string, Set<() => void>>();
const inFlightLoads = new Map<string, Promise<void>>();
const loadedKeys = new Set<string>();

export function autoContinueSettingsKey(projectId: string | null): string {
	return projectId ?? "__global__";
}

export function getAutoContinueSettingsEntry(key: string): AutoContinueSettingsEntry {
	return entries.get(key) ?? EMPTY_ENTRY;
}

function setEntry(key: string, patch: Partial<AutoContinueSettingsEntry>): void {
	const current = getAutoContinueSettingsEntry(key);
	const next: AutoContinueSettingsEntry = { ...current, ...patch };
	if (next.settings === current.settings && next.isSaving === current.isSaving) {
		return;
	}
	entries.set(key, next);
	for (const listener of listeners.get(key) ?? []) {
		listener();
	}
}

export function subscribeAutoContinueSettings(key: string, listener: () => void): () => void {
	let keyListeners = listeners.get(key);
	if (!keyListeners) {
		keyListeners = new Set();
		listeners.set(key, keyListeners);
	}
	keyListeners.add(listener);
	return () => {
		keyListeners.delete(listener);
	};
}

/** Loads once per project. A failed load leaves the feature off, which is the safe default. */
export function loadAutoContinueSettingsOnce(projectId: string | null): Promise<void> {
	const key = autoContinueSettingsKey(projectId);
	if (loadedKeys.has(key)) {
		return Promise.resolve();
	}
	const existing = inFlightLoads.get(key);
	if (existing) {
		return existing;
	}
	const pending = fetchAutoContinueSettings(projectId)
		.then((settings) => {
			loadedKeys.add(key);
			setEntry(key, { settings });
		})
		.catch(() => {
			// Settings are optional: without them auto-continue simply stays off.
		})
		.finally(() => {
			inFlightLoads.delete(key);
		});
	inFlightLoads.set(key, pending);
	return pending;
}

export async function saveAutoContinueSettingsForProject(
	projectId: string | null,
	patch: AutoContinueSettingsPatch,
): Promise<AutoContinueSettingsView> {
	const key = autoContinueSettingsKey(projectId);
	setEntry(key, { isSaving: true });
	try {
		const settings = await saveAutoContinueSettings(projectId, patch);
		loadedKeys.add(key);
		setEntry(key, { settings, isSaving: false });
		return settings;
	} catch (error) {
		setEntry(key, { isSaving: false });
		throw error;
	}
}

/** Test seam: the module-level cache otherwise outlives a test file. */
export function clearAutoContinueSettingsStore(): void {
	entries.clear();
	listeners.clear();
	inFlightLoads.clear();
	loadedKeys.clear();
}
