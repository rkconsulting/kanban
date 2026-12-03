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
	RuntimeProjectMemoryResponse,
	RuntimeProjectMemorySettings,
} from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";
import {
	describeMemoryJobSkip,
	describeMemoryJobSuccess,
	MEMORY_JOB_LABELS,
	type ProjectMemoryJobKind,
} from "@/utils/project-memory-job";

export interface UseProjectMemoryResult {
	memory: RuntimeProjectMemoryResponse | null;
	draftContent: string;
	draftSettings: RuntimeProjectMemorySettings | null;
	isLoading: boolean;
	isSaving: boolean;
	/** Which job is in flight, so the buttons can say what they are doing. */
	runningJob: ProjectMemoryJobKind | null;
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
	const [runningJob, setRunningJob] = useState<ProjectMemoryJobKind | null>(null);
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
		async (kind: ProjectMemoryJobKind) => {
			setRunningJob(kind);
			setError(null);
			try {
				const result =
					kind === "consolidate"
						? await consolidateProjectMemory(workspaceId)
						: await compactProjectMemory(workspaceId);
				// A pass that did no work is still a successful pass. Say what
				// happened either way, or the click looks like it did nothing.
				if (!result.ok) {
					if (result.error) {
						setError(result.error);
						showAppToast({
							intent: "danger",
							message: `Project memory ${MEMORY_JOB_LABELS[kind].noun} failed: ${result.error}`,
						});
					}
				} else if (result.processed === 0) {
					showAppToast({ intent: "primary", message: describeMemoryJobSkip(result.skipped) });
				} else {
					showAppToast({ intent: "success", message: describeMemoryJobSuccess(kind, result.processed) });
					notifyMemoryCommit(result.commit);
				}
				void query.refetch();
			} catch (jobError) {
				setError(toMessage(jobError));
			} finally {
				setRunningJob(null);
			}
		},
		[query.refetch, workspaceId],
	);

	const consolidate = useCallback(async () => await runJob("consolidate"), [runJob]);
	const compact = useCallback(async () => await runJob("compact"), [runJob]);
	const refresh = useCallback(() => {
		void query.refetch();
	}, [query.refetch]);

	return {
		memory: query.data,
		draftContent,
		draftSettings,
		isLoading: query.isLoading && query.data === null,
		isSaving,
		runningJob,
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
		return;
	}
	if (commit.skipReason === "not_a_git_repository") {
		showAppToast({
			intent: "warning",
			message: "Project memory updated. This project is not a git repository, so it stays uncommitted.",
		});
	}
	// `no_memory_changes` is silent on purpose: the rewrite produced the same file.
}
