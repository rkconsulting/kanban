// Loads the auto-continue settings once per project and exposes a save that refreshes them.
//
// Separate from `use-runtime-config` on purpose: these settings are their own endpoint (they hold
// an OpenRouter key), and the board only needs `enabled` to decide whether to ask for decisions.

// Auto-continue settings, shared by every surface.
//
// The state itself lives in `stores/auto-continue-settings-store.ts`, so the board's `enabled`
// flag and the settings editor always agree: saving in the dialog takes effect without a reload.

import { useCallback, useEffect, useSyncExternalStore } from "react";

import type { AutoContinueSettingsPatch, AutoContinueSettingsView } from "@/runtime/auto-continue-query";
import {
	autoContinueSettingsKey,
	getAutoContinueSettingsEntry,
	loadAutoContinueSettingsOnce,
	saveAutoContinueSettingsForProject,
	subscribeAutoContinueSettings,
} from "@/stores/auto-continue-settings-store";

export interface UseAutoContinueSettingsResult {
	settings: AutoContinueSettingsView | null;
	isSaving: boolean;
	save: (patch: AutoContinueSettingsPatch) => Promise<void>;
}

export function useAutoContinueSettings(currentProjectId: string | null): UseAutoContinueSettingsResult {
	const key = autoContinueSettingsKey(currentProjectId);
	const entry = useSyncExternalStore(
		useCallback((listener: () => void) => subscribeAutoContinueSettings(key, listener), [key]),
		useCallback(() => getAutoContinueSettingsEntry(key), [key]),
		useCallback(() => getAutoContinueSettingsEntry(key), [key]),
	);

	useEffect(() => {
		void loadAutoContinueSettingsOnce(currentProjectId);
	}, [currentProjectId]);

	const save = useCallback(
		async (patch: AutoContinueSettingsPatch) => {
			await saveAutoContinueSettingsForProject(currentProjectId, patch);
		},
		[currentProjectId],
	);

	return { settings: entry.settings, isSaving: entry.isSaving, save };
}
