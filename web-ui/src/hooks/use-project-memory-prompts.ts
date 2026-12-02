// Domain state for the global memory prompts shown in Settings -> Memory.
// The prompts are shared by every project, so this hook is not workspace-scoped
// beyond picking which runtime answers the call.
import { useCallback, useEffect, useState } from "react";
import { fetchProjectMemoryPrompts, saveProjectMemoryPrompts } from "@/runtime/project-memory-query";
import type { RuntimeProjectMemoryPrompts } from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";

export type ProjectMemoryPromptField = "creationPrompt" | "compactionPrompt";

export interface UseProjectMemoryPromptsResult {
	prompts: RuntimeProjectMemoryPrompts | null;
	draftCreationPrompt: string;
	draftCompactionPrompt: string;
	defaults: { creationPrompt: string; compactionPrompt: string };
	hasUnsavedChanges: boolean;
	isLoading: boolean;
	isSaving: boolean;
	error: string | null;
	setDraftPrompt: (field: ProjectMemoryPromptField, value: string) => void;
	resetPromptToDefault: (field: ProjectMemoryPromptField) => void;
	save: () => Promise<boolean>;
}

export function useProjectMemoryPrompts(workspaceId: string | null, enabled: boolean): UseProjectMemoryPromptsResult {
	const queryFn = useCallback(async () => await fetchProjectMemoryPrompts(workspaceId), [workspaceId]);
	const query = useTrpcQuery<RuntimeProjectMemoryPrompts>({ enabled, queryFn });
	const [draftCreationPrompt, setDraftCreationPrompt] = useState("");
	const [draftCompactionPrompt, setDraftCompactionPrompt] = useState("");
	const [isSaving, setIsSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const creationPrompt = query.data?.creationPrompt ?? null;
	const compactionPrompt = query.data?.compactionPrompt ?? null;

	useEffect(() => {
		if (creationPrompt === null || compactionPrompt === null) {
			return;
		}
		setDraftCreationPrompt(creationPrompt);
		setDraftCompactionPrompt(compactionPrompt);
	}, [creationPrompt, compactionPrompt]);

	const creationPromptDefault = query.data?.creationPromptDefault ?? "";
	const compactionPromptDefault = query.data?.compactionPromptDefault ?? "";
	const defaults = { creationPrompt: creationPromptDefault, compactionPrompt: compactionPromptDefault };
	const setDraftPrompt = useCallback((field: ProjectMemoryPromptField, value: string) => {
		if (field === "creationPrompt") {
			setDraftCreationPrompt(value);
			return;
		}
		setDraftCompactionPrompt(value);
	}, []);
	const resetPromptToDefault = useCallback(
		(field: ProjectMemoryPromptField) => {
			setDraftPrompt(field, field === "creationPrompt" ? creationPromptDefault : compactionPromptDefault);
		},
		[compactionPromptDefault, creationPromptDefault, setDraftPrompt],
	);

	const setData = query.setData;
	const save = useCallback(async () => {
		setIsSaving(true);
		setError(null);
		try {
			const next = await saveProjectMemoryPrompts(workspaceId, {
				creationPrompt: draftCreationPrompt,
				compactionPrompt: draftCompactionPrompt,
			});
			setData(next);
			return true;
		} catch (saveError) {
			setError(toMessage(saveError));
			return false;
		} finally {
			setIsSaving(false);
		}
	}, [draftCompactionPrompt, draftCreationPrompt, setData, workspaceId]);

	const hasUnsavedChanges =
		query.data !== null &&
		(draftCreationPrompt !== (creationPrompt ?? "") || draftCompactionPrompt !== (compactionPrompt ?? ""));

	return {
		prompts: query.data,
		draftCreationPrompt,
		draftCompactionPrompt,
		defaults,
		hasUnsavedChanges,
		isLoading: query.isLoading && query.data === null,
		isSaving,
		error,
		setDraftPrompt,
		resetPromptToDefault,
		save,
	};
}

function toMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
