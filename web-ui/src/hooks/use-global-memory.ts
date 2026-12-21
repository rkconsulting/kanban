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
import type { RuntimeGlobalMemoryResponse, RuntimeGlobalMemorySettings } from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";
import { describeMemoryError, type GlobalMemoryJobKind, toastGlobalMemoryJob } from "@/utils/global-memory-job";

export type { GlobalMemoryJobKind };

/**
 * What teaching a shorthand produced. A conflict is not a failure: it is the
 * one outcome the user has to decide on (re-point, or leave the other project
 * owning it), so it comes back as a value the editor can act on.
 */
export type ShorthandTeachOutcome =
	| { status: "ok" }
	| { status: "conflict"; previousProject: string }
	| { status: "error"; message: string };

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
	teachShorthand: (project: string, shorthand: string, force?: boolean) => Promise<ShorthandTeachOutcome>;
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
				setError(describeMemoryError(saveError));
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
				toastGlobalMemoryJob(kind, result);
				query.refetch();
			} catch (jobError) {
				setError(describeMemoryError(jobError));
			} finally {
				setRunningJob(null);
			}
		},
		[query.refetch],
	);

	const consolidate = useCallback(async () => await runJob("consolidate"), [runJob]);
	const compact = useCallback(async () => await runJob("compact"), [runJob]);

	// The outcome is reported where the action was taken (a toast) and returned to
	// the editor, because the section footer is far below the Teach button: a
	// refusal printed there looks exactly like nothing happening.
	const teachShorthand = useCallback(
		async (project: string, shorthand: string, force = false): Promise<ShorthandTeachOutcome> => {
			setError(null);
			try {
				const result = await setGlobalShorthand(project, shorthand, force);
				if (!result.ok) {
					return { status: "conflict", previousProject: result.conflict.previousProject };
				}
				setData(result.memory);
				const label = result.memory.projects.find((entry) => entry.workspaceId === project)?.name ?? project;
				showAppToast({ intent: "success", message: `Shorthand ${shorthand} → ${label}.` });
				return { status: "ok" };
			} catch (saveError) {
				const message = describeMemoryError(saveError);
				showAppToast({ intent: "danger", message });
				return { status: "error", message };
			}
		},
		[setData],
	);

	const removeShorthand = useCallback(
		async (shorthand: string) => {
			setError(null);
			try {
				setData(await removeGlobalShorthand(shorthand));
				showAppToast({ intent: "success", message: `Removed the ${shorthand} shorthand.` });
			} catch (saveError) {
				showAppToast({ intent: "danger", message: describeMemoryError(saveError) });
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
			setError(describeMemoryError(distillError));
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
				setError(describeMemoryError(appendError));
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
