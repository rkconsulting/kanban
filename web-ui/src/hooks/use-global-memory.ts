// Domain state for machine-wide global memory: the document, its toggles and
// budget, the shorthand table, the background passes, and the review-only
// distillation into `.clinerules`.
import { useCallback, useEffect, useState } from "react";
import { showAppToast } from "@/components/app-toaster";
import {
	appendRulesToClineRules,
	compactGlobalMemory,
	consolidateGlobalMemory,
	distillGlobalMemory,
	fetchGlobalMemory,
	removeGlobalShorthand,
	saveGlobalMemoryContent,
	saveGlobalMemorySettings,
	setGlobalShorthand,
} from "@/runtime/global-memory-query";
import type {
	RuntimeGlobalMemoryJobResponse,
	RuntimeGlobalMemoryResponse,
	RuntimeGlobalMemorySettings,
} from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";
import { describeGlobalMemoryJobSkip } from "@/utils/global-memory-job";

export type GlobalMemoryJobKind = "consolidate" | "compact";

export interface UseGlobalMemoryResult {
	memory: RuntimeGlobalMemoryResponse | null;
	draftContent: string;
	draftSettings: RuntimeGlobalMemorySettings | null;
	isLoading: boolean;
	isSaving: boolean;
	runningJob: GlobalMemoryJobKind | null;
	error: string | null;
	proposal: string | null;
	isDistilling: boolean;
	setDraftContent: (content: string) => void;
	setDraftSettings: (settings: RuntimeGlobalMemorySettings) => void;
	saveContent: () => Promise<void>;
	saveSettings: () => Promise<void>;
	consolidate: () => Promise<void>;
	compact: () => Promise<void>;
	teachShorthand: (project: string, shorthand: string, force?: boolean) => Promise<void>;
	removeShorthand: (shorthand: string) => Promise<void>;
	distill: (workspaceId: string | null) => Promise<void>;
	appendProposal: (workspaceId: string | null) => Promise<void>;
	clearProposal: () => void;
	refresh: () => void;
}

export function useGlobalMemory(enabled: boolean): UseGlobalMemoryResult {
	const queryFn = useCallback(async () => await fetchGlobalMemory(), []);
	const query = useTrpcQuery<RuntimeGlobalMemoryResponse>({ enabled, queryFn });
	const [draftContent, setDraftContent] = useState("");
	const [draftSettings, setDraftSettings] = useState<RuntimeGlobalMemorySettings | null>(null);
	const [isSaving, setIsSaving] = useState(false);
	const [runningJob, setRunningJob] = useState<GlobalMemoryJobKind | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [proposal, setProposal] = useState<string | null>(null);
	const [isDistilling, setIsDistilling] = useState(false);
	const setData = query.setData;

	useEffect(() => {
		if (!query.data) {
			return;
		}
		setDraftContent(query.data.content);
		setDraftSettings(query.data.settings);
	}, [query.data]);

	const runSave = useCallback(
		async (action: () => Promise<RuntimeGlobalMemoryResponse>) => {
			setIsSaving(true);
			setError(null);
			try {
				setData(await action());
			} catch (saveError) {
				setError(toMessage(saveError));
			} finally {
				setIsSaving(false);
			}
		},
		[setData],
	);

	const saveContent = useCallback(
		async () => await runSave(async () => await saveGlobalMemoryContent(draftContent)),
		[draftContent, runSave],
	);

	const saveSettings = useCallback(async () => {
		if (!draftSettings) {
			return;
		}
		await runSave(
			async () =>
				await saveGlobalMemorySettings({
					enabled: draftSettings.enabled,
					maxBytes: draftSettings.maxBytes,
					consolidationEnabled: draftSettings.consolidationEnabled,
					compactionEnabled: draftSettings.compactionEnabled,
				}),
		);
	}, [draftSettings, runSave]);

	const runJob = useCallback(
		async (kind: GlobalMemoryJobKind) => {
			setRunningJob(kind);
			setError(null);
			try {
				const result = kind === "consolidate" ? await consolidateGlobalMemory() : await compactGlobalMemory();
				notifyJob(kind, result);
				query.refetch();
			} catch (jobError) {
				setError(toMessage(jobError));
			} finally {
				setRunningJob(null);
			}
		},
		[query.refetch],
	);

	const consolidate = useCallback(async () => await runJob("consolidate"), [runJob]);
	const compact = useCallback(async () => await runJob("compact"), [runJob]);

	const teachShorthand = useCallback(
		async (project: string, shorthand: string, force = false) => {
			setError(null);
			try {
				setData(await setGlobalShorthand(project, shorthand, force));
			} catch (saveError) {
				setError(toMessage(saveError));
			}
		},
		[setData],
	);

	const removeShorthand = useCallback(
		async (shorthand: string) => {
			setError(null);
			try {
				setData(await removeGlobalShorthand(shorthand));
			} catch (saveError) {
				setError(toMessage(saveError));
			}
		},
		[setData],
	);

	const distill = useCallback(async (workspaceId: string | null) => {
		setIsDistilling(true);
		setError(null);
		try {
			const result = await distillGlobalMemory(workspaceId);
			if (!result.ok) {
				setError(result.error ?? "Distillation failed.");
				return;
			}
			setProposal(result.proposal);
			if (!result.proposal) {
				showAppToast({
					intent: "primary",
					message:
						result.skipped === "memory_empty"
							? "Global memory is empty, so there is nothing to distill."
							: "Nothing in global memory is portable enough to become a rule.",
				});
			}
		} catch (distillError) {
			setError(toMessage(distillError));
		} finally {
			setIsDistilling(false);
		}
	}, []);

	const appendProposal = useCallback(
		async (workspaceId: string | null) => {
			if (!proposal?.trim()) {
				return;
			}
			setError(null);
			try {
				const written = await appendRulesToClineRules(workspaceId, proposal);
				setProposal(null);
				showAppToast({ intent: "success", message: `Rules appended to ${written.path}` });
			} catch (appendError) {
				setError(toMessage(appendError));
			}
		},
		[proposal],
	);

	const clearProposal = useCallback(() => setProposal(null), []);
	const refresh = useCallback(() => query.refetch(), [query.refetch]);

	return {
		memory: query.data,
		draftContent,
		draftSettings,
		isLoading: query.isLoading && query.data === null,
		isSaving,
		runningJob,
		error,
		proposal,
		isDistilling,
		setDraftContent,
		setDraftSettings,
		saveContent,
		saveSettings,
		consolidate,
		compact,
		teachShorthand,
		removeShorthand,
		distill,
		appendProposal,
		clearProposal,
		refresh,
	};
}

/** A pass that did no work is still a success — say why, or the click looks dead. */
function notifyJob(kind: GlobalMemoryJobKind, result: RuntimeGlobalMemoryJobResponse): void {
	const noun = kind === "consolidate" ? "consolidation" : "compaction";
	if (!result.ok) {
		showAppToast({
			intent: "danger",
			message: `Global memory ${noun} failed: ${result.error ?? "unknown error"}`,
		});
		return;
	}
	if (result.processed === 0) {
		showAppToast({ intent: "primary", message: describeGlobalMemoryJobSkip(result.skipped) });
		return;
	}
	showAppToast({
		intent: "success",
		message:
			kind === "consolidate"
				? `Folded ${result.processed} project ${result.processed === 1 ? "memory" : "memories"} into global memory.`
				: "Global memory compacted.",
	});
}

function toMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
