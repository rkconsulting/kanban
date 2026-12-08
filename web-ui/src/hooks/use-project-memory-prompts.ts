// Domain state for the memory prompts shown in Settings -> Memory.
//
// Both memory layers keep their prompts here: they are app-wide defaults, so this
// hook is not workspace-scoped beyond picking which runtime answers the call.
import { useCallback, useEffect, useState } from "react";
import { fetchProjectMemoryPrompts, saveProjectMemoryPrompts } from "@/runtime/project-memory-query";
import type { RuntimeProjectMemoryPrompts } from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";

export type ProjectMemoryPromptField =
	| "creationPrompt"
	| "compactionPrompt"
	| "mergePrompt"
	| "globalCreationPrompt"
	| "globalCompactionPrompt"
	| "archiveDigestPrompt";

const PROMPT_FIELDS: readonly ProjectMemoryPromptField[] = [
	"creationPrompt",
	"compactionPrompt",
	"mergePrompt",
	"globalCreationPrompt",
	"globalCompactionPrompt",
	"archiveDigestPrompt",
];

export type PromptDrafts = Record<ProjectMemoryPromptField, string>;

function toDrafts(prompts: RuntimeProjectMemoryPrompts): PromptDrafts {
	return {
		creationPrompt: prompts.creationPrompt,
		compactionPrompt: prompts.compactionPrompt,
		mergePrompt: prompts.mergePrompt,
		globalCreationPrompt: prompts.globalCreationPrompt,
		globalCompactionPrompt: prompts.globalCompactionPrompt,
		archiveDigestPrompt: prompts.archiveDigestPrompt,
	};
}

export function promptDefaults(prompts: RuntimeProjectMemoryPrompts): PromptDrafts {
	return {
		creationPrompt: prompts.creationPromptDefault,
		compactionPrompt: prompts.compactionPromptDefault,
		mergePrompt: prompts.mergePromptDefault,
		globalCreationPrompt: prompts.globalCreationPromptDefault,
		globalCompactionPrompt: prompts.globalCompactionPromptDefault,
		archiveDigestPrompt: prompts.archiveDigestPromptDefault,
	};
}

export interface UseProjectMemoryPromptsResult {
	prompts: RuntimeProjectMemoryPrompts | null;
	drafts: PromptDrafts;
	defaults: PromptDrafts;
	hasUnsavedChanges: boolean;
	isLoading: boolean;
	isSaving: boolean;
	error: string | null;
	setDraftPrompt: (field: ProjectMemoryPromptField, value: string) => void;
	resetPromptToDefault: (field: ProjectMemoryPromptField) => void;
	save: () => Promise<boolean>;
}

const EMPTY_DRAFTS: PromptDrafts = {
	creationPrompt: "",
	compactionPrompt: "",
	mergePrompt: "",
	globalCreationPrompt: "",
	globalCompactionPrompt: "",
	archiveDigestPrompt: "",
};

export function useProjectMemoryPrompts(workspaceId: string | null, enabled: boolean): UseProjectMemoryPromptsResult {
	const queryFn = useCallback(async () => await fetchProjectMemoryPrompts(workspaceId), [workspaceId]);
	const query = useTrpcQuery<RuntimeProjectMemoryPrompts>({ enabled, queryFn });
	const [drafts, setDrafts] = useState<PromptDrafts>(EMPTY_DRAFTS);
	const [isSaving, setIsSaving] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const data = query.data;

	useEffect(() => {
		if (data) {
			setDrafts(toDrafts(data));
		}
	}, [data]);

	const defaults = data ? promptDefaults(data) : EMPTY_DRAFTS;
	const setDraftPrompt = useCallback((field: ProjectMemoryPromptField, value: string) => {
		setDrafts((current) => ({ ...current, [field]: value }));
	}, []);
	const resetPromptToDefault = useCallback(
		(field: ProjectMemoryPromptField) => {
			setDrafts((current) => ({ ...current, [field]: defaults[field] }));
		},
		[defaults],
	);

	const setData = query.setData;
	const save = useCallback(async () => {
		setIsSaving(true);
		setError(null);
		try {
			setData(
				await saveProjectMemoryPrompts(workspaceId, {
					creationPrompt: drafts.creationPrompt,
					compactionPrompt: drafts.compactionPrompt,
					mergePrompt: drafts.mergePrompt,
					globalCreationPrompt: drafts.globalCreationPrompt,
					globalCompactionPrompt: drafts.globalCompactionPrompt,
					archiveDigestPrompt: drafts.archiveDigestPrompt,
				}),
			);
			return true;
		} catch (saveError) {
			setError(saveError instanceof Error ? saveError.message : String(saveError));
			return false;
		} finally {
			setIsSaving(false);
		}
	}, [drafts, setData, workspaceId]);

	const hasUnsavedChanges = data !== null && PROMPT_FIELDS.some((field) => drafts[field] !== data[field]);

	return {
		prompts: data,
		drafts,
		defaults,
		hasUnsavedChanges,
		isLoading: query.isLoading && data === null,
		isSaving,
		error,
		setDraftPrompt,
		resetPromptToDefault,
		save,
	};
}
