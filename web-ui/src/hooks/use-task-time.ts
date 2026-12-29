// Domain state for one task's tracked time and its report.
//
// A report is never "final": it is generated out of band, can be regenerated at any time, and can
// be edited and saved. While a generation runs (`reportGenerating`) this hook polls `getTaskTime`
// so the dialog's report box fills in by itself when the text lands.
import { useCallback, useEffect, useState } from "react";

import { showAppToast } from "@/components/app-toaster";
import { fetchTaskTime, generateTaskTimeReport, saveTaskTimeReportText } from "@/runtime/time-tracking-query";
import type { RuntimeTaskTimeManualInput, RuntimeTaskTimeResponse } from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";

/** How often the dialog polls while a generation is running. */
export const REPORT_POLL_INTERVAL_MS = 1500;

export interface UseTaskTimeResult {
	data: RuntimeTaskTimeResponse | null;
	isLoading: boolean;
	/** True while a report is being generated (server-side flag, includes a joined generation). */
	isGenerating: boolean;
	isSavingReport: boolean;
	refetch: () => Promise<void>;
	/** Starts a generation; `language` overrides the global default for this report only. */
	generate: (input?: { language?: "en" | "de"; manual?: RuntimeTaskTimeManualInput[] }) => Promise<void>;
	/** Replaces the current report's text with the given markdown. */
	saveReport: (markdown: string) => Promise<void>;
}

function reasonLabel(reason: string | null): string {
	switch (reason) {
		case "disabled":
			return "Time tracking is switched off in Settings → Time tracking.";
		case "no_model":
			return "No model provider is configured, so the report cannot be generated.";
		default:
			return reason ? `The report was not generated (${reason}).` : "The report was not generated.";
	}
}

export function useTaskTime(workspaceId: string | null, taskId: string, enabled: boolean): UseTaskTimeResult {
	const queryFn = useCallback(async () => await fetchTaskTime(workspaceId, taskId), [workspaceId, taskId]);
	const query = useTrpcQuery<RuntimeTaskTimeResponse>({ enabled, queryFn });
	const [isSubmitting, setIsSubmitting] = useState(false);
	const [isSavingReport, setIsSavingReport] = useState(false);

	const isGenerating = query.data?.reportGenerating ?? false;
	const { refetch } = query;

	// Poll while the runtime is generating: the completion is a one-shot call, so nothing pushes
	// the result and the dialog is the only place it is shown.
	useEffect(() => {
		if (!enabled || !isGenerating) {
			return;
		}
		const timeoutId = window.setTimeout(() => {
			void refetch();
		}, REPORT_POLL_INTERVAL_MS);
		return () => window.clearTimeout(timeoutId);
	}, [enabled, isGenerating, refetch]);

	const generate = useCallback(
		async (input?: { language?: "en" | "de"; manual?: RuntimeTaskTimeManualInput[] }) => {
			setIsSubmitting(true);
			try {
				const response = await generateTaskTimeReport(workspaceId, {
					taskId,
					...(input?.language ? { language: input.language } : {}),
					...(input?.manual ? { manual: input.manual } : {}),
				});
				if (!response.ok) {
					showAppToast({ intent: "danger", message: reasonLabel(response.reason) });
					return;
				}
				await query.refetch();
			} catch (error) {
				showAppToast({ intent: "danger", message: error instanceof Error ? error.message : String(error) });
			} finally {
				setIsSubmitting(false);
			}
		},
		[refetch, taskId, workspaceId],
	);

	const saveReport = useCallback(
		async (markdown: string) => {
			setIsSavingReport(true);
			try {
				const next = await saveTaskTimeReportText(workspaceId, { taskId, markdown });
				query.setData(next);
				showAppToast({ intent: "success", message: "Report saved." });
			} catch (error) {
				showAppToast({ intent: "danger", message: error instanceof Error ? error.message : String(error) });
			} finally {
				setIsSavingReport(false);
			}
		},
		[refetch, taskId, workspaceId],
	);

	return {
		data: query.data,
		isLoading: query.isLoading,
		isGenerating: isGenerating || isSubmitting,
		isSavingReport,
		refetch: async () => {
			await refetch();
		},
		generate,
		saveReport,
	};
}
