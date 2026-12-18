// Domain state for one task's tracked time and its report.
import { useCallback, useState } from "react";

import { showAppToast } from "@/components/app-toaster";
import { fetchTaskTime, finalizeTaskTime } from "@/runtime/time-tracking-query";
import type { RuntimeTaskTimeManualInput, RuntimeTaskTimeResponse } from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";

export interface UseTaskTimeResult {
	data: RuntimeTaskTimeResponse | null;
	isLoading: boolean;
	isFinalizing: boolean;
	refetch: () => Promise<void>;
	/** Saves the extra positions and dispatches the finalizing agent turn. */
	finalize: (input: { manual: RuntimeTaskTimeManualInput[]; language?: "en" | "de" }) => Promise<void>;
}

function reasonLabel(reason: string | null): string {
	switch (reason) {
		case "disabled":
			return "Time tracking is switched off in Settings → Time tracking.";
		case "send_failed":
			return "The finalizing turn could not be started.";
		default:
			return reason ? `Nothing was finalized (${reason}).` : "Nothing was finalized.";
	}
}

export function useTaskTime(workspaceId: string | null, taskId: string, enabled: boolean): UseTaskTimeResult {
	const queryFn = useCallback(async () => await fetchTaskTime(workspaceId, taskId), [workspaceId, taskId]);
	const query = useTrpcQuery<RuntimeTaskTimeResponse>({ enabled, queryFn });
	const [isFinalizing, setIsFinalizing] = useState(false);

	const finalize = useCallback(
		async (input: { manual: RuntimeTaskTimeManualInput[]; language?: "en" | "de" }) => {
			setIsFinalizing(true);
			try {
				const response = await finalizeTaskTime(workspaceId, {
					taskId,
					manual: input.manual,
					...(input.language ? { language: input.language } : {}),
				});
				if (!response.ok || !response.dispatched) {
					showAppToast({ intent: "danger", message: reasonLabel(response.reason) });
					return;
				}
				showAppToast({
					intent: "success",
					message: "Finalizing turn started — the agent writes the report in its transcript.",
				});
			} catch (error) {
				showAppToast({ intent: "danger", message: error instanceof Error ? error.message : String(error) });
			} finally {
				setIsFinalizing(false);
			}
		},
		[taskId, workspaceId],
	);

	return {
		data: query.data,
		isLoading: query.isLoading,
		isFinalizing,
		refetch: async () => {
			await query.refetch();
		},
		finalize,
	};
}
