// Loads the credential bindings and exposes save/test.
//
// Same shape as `use-turn-guard-settings`: one machine-wide endpoint, a save that replaces the whole
// response, and an error string for the section footer. Saving returns the re-read settings, because
// the runtime re-resolves every binding as part of the save and the panel must show that outcome
// rather than its own guess.
import { useCallback, useEffect, useState } from "react";
import {
	fetchSecretOptions,
	fetchSecretsSettings,
	saveSecretsSettings,
	testSecretByName,
} from "@/runtime/secrets-query";
import type {
	RuntimeSecretOptionsResponse,
	RuntimeSecretProviderId,
	RuntimeSecretsSaveRequest,
	RuntimeSecretsSettings,
	RuntimeSecretTestResponse,
} from "@/runtime/types";

export interface UseSecretsResult {
	settings: RuntimeSecretsSettings | null;
	isLoading: boolean;
	isSaving: boolean;
	error: string | null;
	save: (input: RuntimeSecretsSaveRequest) => Promise<void>;
	test: (name: string) => Promise<RuntimeSecretTestResponse>;
	loadOptions: (provider: RuntimeSecretProviderId) => Promise<RuntimeSecretOptionsResponse>;
}

export function useSecrets(): UseSecretsResult {
	const [settings, setSettings] = useState<RuntimeSecretsSettings | null>(null);
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		let cancelled = false;
		void (async () => {
			try {
				const loaded = await fetchSecretsSettings();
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

	const save = useCallback(async (input: RuntimeSecretsSaveRequest) => {
		setIsSaving(true);
		setError(null);
		try {
			setSettings(await saveSecretsSettings(input));
		} catch (saveError) {
			setError(saveError instanceof Error ? saveError.message : String(saveError));
		} finally {
			setIsSaving(false);
		}
	}, []);

	const test = useCallback(async (name: string) => await testSecretByName(name), []);

	const loadOptions = useCallback(async (provider: RuntimeSecretProviderId) => await fetchSecretOptions(provider), []);

	return { settings, isLoading, isSaving, error, save, test, loadOptions };
}
