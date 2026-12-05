// Domain state for the local raw history archive: its size, its housekeeping
// policy, and the two destructive actions — both of which default to a dry run.
import { useCallback, useEffect, useState } from "react";
import { showAppToast } from "@/components/app-toaster";
import {
	compactArchive,
	fetchArchivePolicy,
	fetchArchiveStats,
	pruneArchive,
	saveArchivePolicy,
} from "@/runtime/global-memory-query";
import type {
	RuntimeArchiveCompactResponse,
	RuntimeArchivePolicy,
	RuntimeArchivePruneResponse,
	RuntimeArchiveWorkspaceStats,
} from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";

export type ArchiveAction = "prune" | "compact";
export type ArchivePreview = RuntimeArchivePruneResponse | RuntimeArchiveCompactResponse;

export interface UseArchiveResult {
	stats: RuntimeArchiveWorkspaceStats | null;
	policy: RuntimeArchivePolicy | null;
	draftPolicy: RuntimeArchivePolicy | null;
	preview: ArchivePreview | null;
	previewAction: ArchiveAction | null;
	isLoading: boolean;
	isRunning: boolean;
	error: string | null;
	setDraftPolicy: (policy: RuntimeArchivePolicy) => void;
	savePolicy: () => Promise<void>;
	runPreview: (action: ArchiveAction) => Promise<void>;
	applyAction: () => Promise<void>;
	dismissPreview: () => void;
	refresh: () => void;
}

export function useArchive(workspaceId: string | null, enabled: boolean): UseArchiveResult {
	const statsQueryFn = useCallback(async () => await fetchArchiveStats(workspaceId), [workspaceId]);
	const statsQuery = useTrpcQuery<RuntimeArchiveWorkspaceStats>({
		enabled: enabled && workspaceId !== null,
		queryFn: statsQueryFn,
	});
	const policyQueryFn = useCallback(async () => await fetchArchivePolicy(), []);
	const policyQuery = useTrpcQuery<RuntimeArchivePolicy>({ enabled, queryFn: policyQueryFn });
	const [draftPolicy, setDraftPolicy] = useState<RuntimeArchivePolicy | null>(null);
	const [preview, setPreview] = useState<ArchivePreview | null>(null);
	const [previewAction, setPreviewAction] = useState<ArchiveAction | null>(null);
	const [isRunning, setIsRunning] = useState(false);
	const [error, setError] = useState<string | null>(null);

	useEffect(() => {
		if (policyQuery.data) {
			setDraftPolicy(policyQuery.data);
		}
	}, [policyQuery.data]);

	const savePolicyNow = useCallback(async () => {
		if (!draftPolicy) {
			return;
		}
		setError(null);
		try {
			policyQuery.setData(await saveArchivePolicy(draftPolicy));
		} catch (saveError) {
			setError(toMessage(saveError));
		}
	}, [draftPolicy, policyQuery.setData]);

	const runPreview = useCallback(
		async (action: ArchiveAction) => {
			if (!draftPolicy) {
				return;
			}
			setIsRunning(true);
			setError(null);
			try {
				const olderThanDays =
					action === "prune" ? draftPolicy.pruneOlderThanDays : draftPolicy.compactOlderThanDays;
				const result =
					action === "prune"
						? await pruneArchive(workspaceId, { olderThanDays, apply: false })
						: await compactArchive(workspaceId, { olderThanDays, apply: false });
				setPreview(result);
				setPreviewAction(action);
			} catch (previewError) {
				setError(toMessage(previewError));
			} finally {
				setIsRunning(false);
			}
		},
		[draftPolicy, workspaceId],
	);

	const applyCurrentAction = useCallback(async () => {
		if (!previewAction || !draftPolicy) {
			return;
		}
		setIsRunning(true);
		setError(null);
		try {
			const olderThanDays =
				previewAction === "prune" ? draftPolicy.pruneOlderThanDays : draftPolicy.compactOlderThanDays;
			if (previewAction === "prune") {
				const result = await pruneArchive(workspaceId, { olderThanDays, apply: true });
				describeApplied("prune", result);
			} else {
				const result = await compactArchive(workspaceId, { olderThanDays, apply: true });
				describeApplied("compact", result);
			}
			setPreview(null);
			setPreviewAction(null);
			statsQuery.refetch();
		} catch (applyError) {
			setError(toMessage(applyError));
		} finally {
			setIsRunning(false);
		}
	}, [draftPolicy, previewAction, statsQuery.refetch, workspaceId]);

	const dismissPreview = useCallback(() => {
		setPreview(null);
		setPreviewAction(null);
	}, []);
	const refresh = useCallback(() => statsQuery.refetch(), [statsQuery.refetch]);

	return {
		stats: statsQuery.data,
		policy: policyQuery.data,
		draftPolicy,
		preview,
		previewAction,
		isLoading: statsQuery.isLoading && statsQuery.data === null,
		isRunning,
		error,
		setDraftPolicy,
		savePolicy: savePolicyNow,
		runPreview,
		applyAction: applyCurrentAction,
		dismissPreview,
		refresh,
	};
}

/** A destructive action that changed nothing has to say so. */
function describeApplied(action: ArchiveAction, result: ArchivePreview): void {
	if (action === "prune") {
		const prune = result as RuntimeArchivePruneResponse;
		showAppToast({
			intent: prune.result && prune.result.deletedFiles > 0 ? "success" : "primary",
			message:
				prune.result && prune.result.deletedFiles > 0
					? `Pruned ${prune.result.deletedFiles} file(s), ${prune.result.deletedEntries} entries.`
					: "Nothing was old enough to prune.",
		});
		return;
	}
	const compact = result as RuntimeArchiveCompactResponse;
	const files = compact.result?.tasks.reduce((total, task) => total + task.files, 0) ?? 0;
	showAppToast({
		intent: compact.result?.ok && files > 0 ? "success" : "primary",
		message:
			compact.result?.error !== undefined
				? `Archive compaction failed: ${compact.result.error}`
				: files > 0
					? `Compacted ${files} file(s) into ${compact.result?.tasks.length ?? 0} digest(s).`
					: "Nothing was old enough to compact.",
	});
}

function toMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
