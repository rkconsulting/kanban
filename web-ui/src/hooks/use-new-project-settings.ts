// Loads and saves the machine-wide "where new projects are created" setting.
//
// Its own endpoint (like the auto-continue settings) because it belongs to no single project: the
// value decides where `kanban project create <name>` puts folders. Settings -> General edits it.
import { useCallback, useEffect, useState } from "react";

import { getRuntimeTrpcClient } from "@/runtime/trpc-client";

export interface SaveNewProjectSettingsResult {
	ok: boolean;
	error?: string;
}

export interface UseNewProjectSettingsResult {
	/** Absolute directory new projects are created under; null when not configured. */
	root: string | null;
	isLoading: boolean;
	isSaving: boolean;
	save: (root: string | null) => Promise<SaveNewProjectSettingsResult>;
}

export function useNewProjectSettings(workspaceId: string | null): UseNewProjectSettingsResult {
	const [root, setRoot] = useState<string | null>(null);
	const [isLoading, setIsLoading] = useState(true);
	const [isSaving, setIsSaving] = useState(false);

	useEffect(() => {
		let cancelled = false;
		setIsLoading(true);
		void (async () => {
			try {
				const client = getRuntimeTrpcClient(workspaceId);
				const settings = await client.projects.getSettings.query();
				if (!cancelled) {
					setRoot(settings.root);
				}
			} catch {
				// The setting is optional: an unreachable runtime leaves creation unconfigured.
				if (!cancelled) {
					setRoot(null);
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
	}, [workspaceId]);

	const save = useCallback(
		async (next: string | null): Promise<SaveNewProjectSettingsResult> => {
			setIsSaving(true);
			try {
				const client = getRuntimeTrpcClient(workspaceId);
				const saved = await client.projects.saveSettings.mutate({ root: next });
				setRoot(saved.root);
				return { ok: true };
			} catch (error) {
				return { ok: false, error: error instanceof Error ? error.message : String(error) };
			} finally {
				setIsSaving(false);
			}
		},
		[workspaceId],
	);

	return { root, isLoading, isSaving, save };
}
