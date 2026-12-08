// The branch new tasks in this project start from.
//
// It lives in the project's machine-local runtime config (`~/.cline/kanban/projects/<id>/config.json`,
// written through `runtime.saveConfig`), not in localStorage, so every browser and `kanban task create`
// see the same default. It is deliberately *not* written into the committed `.kanban/config.json`: a
// dirty file in the user's checkout blocks base-branch fast-forwards.
import { useCallback, useState } from "react";

import { notifyError } from "@/components/app-toaster";
import { saveRuntimeConfig } from "@/runtime/runtime-config-query";

export interface UseDefaultTaskBaseRefResult {
	/** The stored default exactly as configured; "" when the project has none. */
	configuredDefaultBaseRef: string;
	isSaving: boolean;
	/** Stores (or, for an empty ref, clears) the default. Returns false when the save failed. */
	setDefaultBaseRef: (baseRef: string) => Promise<boolean>;
}

export function useDefaultTaskBaseRef({
	workspaceId,
	configuredDefaultBaseRef,
	onSaved,
}: {
	workspaceId: string | null;
	/** Stored value from the runtime config, so there is one source of truth for every surface. */
	configuredDefaultBaseRef: string | null | undefined;
	/** Re-reads the runtime config after a save so the value is not held in two places. */
	onSaved: () => void;
}): UseDefaultTaskBaseRefResult {
	const [isSaving, setIsSaving] = useState(false);
	const resolvedConfiguredBaseRef = configuredDefaultBaseRef ?? "";

	const setDefaultBaseRef = useCallback(
		async (baseRef: string): Promise<boolean> => {
			if (!workspaceId) {
				return false;
			}
			setIsSaving(true);
			try {
				await saveRuntimeConfig(workspaceId, { defaultBaseRef: baseRef.trim() || null });
				onSaved();
				return true;
			} catch (error) {
				notifyError(
					`Could not save the default base ref: ${error instanceof Error ? error.message : String(error)}`,
				);
				return false;
			} finally {
				setIsSaving(false);
			}
		},
		[onSaved, workspaceId],
	);

	return {
		configuredDefaultBaseRef: resolvedConfiguredBaseRef,
		isSaving,
		setDefaultBaseRef,
	};
}
