// Loads the auto-continue settings once per project and exposes a save that refreshes them.
//
// Separate from `use-runtime-config` on purpose: these settings are their own endpoint (they hold
// an OpenRouter key), and the board only needs `enabled` to decide whether to ask for decisions.

import { useCallback, useEffect, useRef, useState } from "react";

import {
	type AutoContinueSettingsPatch,
	type AutoContinueSettingsView,
	fetchAutoContinueSettings,
	saveAutoContinueSettings,
} from "@/runtime/auto-continue-query";

export interface UseAutoContinueSettingsResult {
	settings: AutoContinueSettingsView | null;
	isSaving: boolean;
	save: (patch: AutoContinueSettingsPatch) => Promise<void>;
}

export function useAutoContinueSettings(currentProjectId: string | null): UseAutoContinueSettingsResult {
	const [settings, setSettings] = useState<AutoContinueSettingsView | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const projectIdRef = useRef(currentProjectId);

	useEffect(() => {
		projectIdRef.current = currentProjectId;
	}, [currentProjectId]);

	useEffect(() => {
		let isActive = true;
		setSettings(null);
		void fetchAutoContinueSettings(currentProjectId)
			.then((next) => {
				if (isActive) {
					setSettings(next);
				}
			})
			.catch(() => {
				// Settings are optional: without them auto-continue simply stays off.
			});
		return () => {
			isActive = false;
		};
	}, [currentProjectId]);

	const save = useCallback(async (patch: AutoContinueSettingsPatch) => {
		setIsSaving(true);
		try {
			const next = await saveAutoContinueSettings(projectIdRef.current, patch);
			setSettings(next);
		} finally {
			setIsSaving(false);
		}
	}, []);

	return { settings, isSaving, save };
}
