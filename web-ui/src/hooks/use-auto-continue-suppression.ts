// "Don't nudge this task" — the per-task auto-continue switch behind the composer's badge.
//
// The flag itself lives on the task's session summary and is stamped runtime-side, so it survives a
// reload, a runtime restart and a second browser, and `evaluateAutoContinue` enforces it too. This
// hook only owns the click: the pending flag and the failure text. The badge re-renders from the
// summary the state stream delivers, which is why nothing here caches the new value.
import { useCallback, useRef, useState } from "react";

import { setTaskAutoContinueDisabled } from "@/runtime/auto-continue-query";

export interface UseAutoContinueSuppressionOptions {
	/** Runtime client scope; null means "no project yet", so the switch is a no-op. */
	workspaceId: string | null;
	taskId: string;
}

export interface UseAutoContinueSuppressionResult {
	isSaving: boolean;
	error: string | null;
	setDisabled: (disabled: boolean) => void;
}

export function useAutoContinueSuppression({
	workspaceId,
	taskId,
}: UseAutoContinueSuppressionOptions): UseAutoContinueSuppressionResult {
	const [isSaving, setIsSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	// A ref, not the state, so a double click cannot fire two mutations before the button disables.
	const savingRef = useRef(false);

	const setDisabled = useCallback(
		(disabled: boolean) => {
			if (!workspaceId || savingRef.current) {
				return;
			}
			savingRef.current = true;
			setIsSaving(true);
			setError(null);
			void setTaskAutoContinueDisabled(workspaceId, taskId, disabled)
				.then((ok) => {
					if (!ok) {
						// The runtime could not stamp a summary for this task: no live session to hold
						// the switch, so say so instead of pretending it took.
						setError("This task has no session for the runtime to record the setting on.");
					}
				})
				.catch((cause: unknown) => {
					setError(cause instanceof Error ? cause.message : String(cause));
				})
				.finally(() => {
					savingRef.current = false;
					setIsSaving(false);
				});
		},
		[taskId, workspaceId],
	);

	return { isSaving, error, setDisabled };
}
