// Loads the machine-wide turn guard settings and exposes a save that re-reads them.
//
// One hook, one endpoint: the settings are global (they describe how this install treats a running
// agent), so there is no per-project key to thread — unlike the auto-continue settings store, which
// also feeds the board's nudging gate.
import { useCallback, useEffect, useState } from "react";
import { fetchTurnGuardSettings, saveTurnGuardSettings } from "@/runtime/turn-guard-query";
import type { RuntimeTurnGuardSettings, RuntimeTurnGuardSettingsSaveRequest } from "@/runtime/types";

export interface UseTurnGuardSettingsResult {
	settings: RuntimeTurnGuardSettings | null;
	isLoading: boolean;
	isSaving: boolean;
	error: string | null;
	save: (patch: RuntimeTurnGuardSettingsSaveRequest) => Promise<void>;
}

export function useTurnGuardSettings(): UseTurnGuardSettingsResult {
	const [settings, setSettings] = useState<RuntimeTurnGuardSettings | null>(null);
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			try {
				const loaded = await fetchTurnGuardSettings();
				if (!cancelled) {
					setSettings(loaded);
				}
			} catch (loadError) {
				if (!cancelled) {
					setError(loadError instanceof Error ? loadError.message : String(loadError));
				}
			} finally {
				if (!cancelled) {
					setIsLoading(false);
				}
			}
		})();
		return () => {
			cancelled = true;
		};
	}, []);

	const save = useCallback(async (patch: RuntimeTurnGuardSettingsSaveRequest) => {
		setIsSaving(true);
		setError(null);
		try {
			const saved = await saveTurnGuardSettings(patch);
			setSettings(saved);
		} catch (saveError) {
			setError(saveError instanceof Error ? saveError.message : String(saveError));
		} finally {
			setIsSaving(false);
		}
	}, []);

	return { settings, isLoading, isSaving, error, save };
}
