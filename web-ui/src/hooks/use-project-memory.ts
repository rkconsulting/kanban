// Domain state for the project memory editor: fetches the current memory,
// tracks local drafts, and runs save/consolidate/compact actions.
import { useCallback, useEffect, useState } from "react";
import { showAppToast } from "@/components/app-toaster";
import {
	compactProjectMemory,
	consolidateProjectMemory,
	fetchProjectMemory,
	saveProjectMemory,
	saveProjectMemorySettings,
} from "@/runtime/project-memory-query";
import type {
	RuntimeProjectMemoryCommit,
	RuntimeProjectMemoryJobResponse,
	RuntimeProjectMemoryResponse,
	RuntimeProjectMemorySettings,
} from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";

export interface UseProjectMemoryResult {
	memory: RuntimeProjectMemoryResponse | null;
	draftContent: string;
	draftSettings: RuntimeProjectMemorySettings | null;
	isLoading: boolean;
	isSaving: boolean;
	isRunningJob: boolean;
	error: string | null;
	setDraftContent: (content: string) => void;
	setDraftSettings: (settings: RuntimeProjectMemorySettings) => void;
	saveContent: () => Promise<void>;
	saveSettings: () => Promise<void>;
	consolidate: () => Promise<void>;
	compact: () => Promise<void>;
	refresh: () => void;
}

export function useProjectMemory(workspaceId: string | null, enabled: boolean): UseProjectMemoryResult {
	const queryFn = useCallback(async () => await fetchProjectMemory(workspaceId), [workspaceId]);
	const query = useTrpcQuery<RuntimeProjectMemoryResponse>({ enabled: enabled && workspaceId !== null, queryFn });
	const [draftContent, setDraftContent] = useState("");
	const [draftSettings, setDraftSettings] = useState<RuntimeProjectMemorySettings | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const [isRunningJob, setIsRunningJob] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (!query.data) {
			return;
		}
		setDraftContent(query.data.content);
		setDraftSettings(query.data.settings);
	}, [query.data]);

	const setData = query.setData;

	const saveContent = useCallback(async () => {
		setIsSaving(true);
		setError(null);
		try {
			const next = await saveProjectMemory(workspaceId, draftContent);
			setData(next);
		} catch (saveError) {
			setError(toMessage(saveError));
		} finally {
			setIsSaving(false);
		}
	}, [draftContent, setData, workspaceId]);

	const saveSettings = useCallback(async () => {
		if (!draftSettings) {
			return;
		}
		setIsSaving(true);
		setError(null);
		try {
			const next = await saveProjectMemorySettings(workspaceId, {
				enabled: draftSettings.enabled,
				consolidationEnabled: draftSettings.consolidationEnabled,
				compactionEnabled: draftSettings.compactionEnabled,
				maxBytes: draftSettings.maxBytes,
			});
			setData(next);
		} catch (saveError) {
			setError(toMessage(saveError));
		} finally {
			setIsSaving(false);
		}
	}, [draftSettings, setData, workspaceId]);

	const runJob = useCallback(
		async (job: (id: string | null) => Promise<RuntimeProjectMemoryJobResponse>) => {
			setIsRunningJob(true);
			setError(null);
			try {
				const result = await job(workspaceId);
				if (!result.ok && result.error) {
					setError(result.error);
				} else {
					notifyMemoryCommit(result.commit);
				}
				void query.refetch();
			} catch (jobError) {
				setError(toMessage(jobError));
			} finally {
				setIsRunningJob(false);
			}
		},
		[query.refetch, workspaceId],
	);

	const consolidate = useCallback(async () => await runJob(consolidateProjectMemory), [runJob]);
	const compact = useCallback(async () => await runJob(compactProjectMemory), [runJob]);
	const refresh = useCallback(() => {
		void query.refetch();
	}, [query.refetch]);

	return {
		memory: query.data,
		draftContent,
		draftSettings,
		isLoading: query.isLoading && query.data === null,
		isSaving,
		isRunningJob,
		error,
		setDraftContent,
		setDraftSettings,
		saveContent,
		saveSettings,
		consolidate,
		compact,
		refresh,
	};
}

function toMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * Auto-generated memory is committed by the runtime. Say what happened to that
 * commit, since a checkout that could not take it leaves the memory unversioned.
 */
function notifyMemoryCommit(commit: RuntimeProjectMemoryCommit | undefined): void {
	if (!commit) {
		return;
	}
	if (commit.error) {
		showAppToast({
			intent: "warning",
			message: `Project memory updated, but committing it failed: ${commit.error}`,
		});
		return;
	}
	if (commit.committed) {
		showAppToast({ intent: "success", message: "Project memory updated and committed." });
		return;
	}
	if (commit.skipReason === "git_operation_in_progress") {
		showAppToast({
			intent: "warning",
			message: "Project memory updated. Left uncommitted while a git operation is in progress.",
		});
		return;
	}
	if (commit.skipReason === "memory_ignored_by_git") {
		showAppToast({
			intent: "warning",
			message: "Project memory updated, but .kanban/ is gitignored here.",
		});
	}
}
