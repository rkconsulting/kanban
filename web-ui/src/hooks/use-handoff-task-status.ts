// Keeps the handoff widget's rows live without polling.
//
// Mount registers the origin task's handoff targets with the runtime and seeds their current
// status in one call; after that the runtime pushes a frame whenever a target's column or session
// changes, and the store is what the widget reads. Two triggers re-seed (mount and window focus),
// both one-shot — there is no interval.
import { useEffect } from "react";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import {
	getHandoffTaskStatus,
	type HandoffTaskStatusEntry,
	ingestHandoffTaskStatuses,
	useHandoffTaskStatusRevision,
} from "@/stores/handoff-task-status-store";

export type { HandoffTaskStatusEntry };

export function useHandoffTaskStatuses(
	originTaskId: string | null,
	enabled: boolean,
): {
	getStatus: (taskId: string) => HandoffTaskStatusEntry | null;
} {
	const isVisible = useDocumentVisibility();
	// Subscribing to the revision is what re-renders the widget when a frame arrives.
	useHandoffTaskStatusRevision();

	useEffect(() => {
		if (!originTaskId || !enabled) {
			return;
		}
		let cancelled = false;
		void (async () => {
			try {
				const response = await getRuntimeTrpcClient(null).handoff.watchTasks.mutate({ originTaskId });
				if (!cancelled) {
					ingestHandoffTaskStatuses(response.tasks);
				}
			} catch {
				// A failed watch is not worth a toast: the rows still render from the tool result
				// and the next mount (or focus) retries.
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [enabled, originTaskId]);

	// Returning to the tab is the one moment a missed frame matters (the socket may have been
	// asleep); re-registering is the same call as mount and costs nothing while idle.
	useEffect(() => {
		if (!originTaskId || !enabled || !isVisible) {
			return;
		}
		let cancelled = false;
		void (async () => {
			try {
				const response = await getRuntimeTrpcClient(null).handoff.getTaskStatuses.query({ originTaskId });
				if (!cancelled) {
					ingestHandoffTaskStatuses(response.tasks);
				}
			} catch {
				// Same as above: the widget keeps the last known state.
			}
		})();
		return () => {
			cancelled = true;
		};
	}, [enabled, isVisible, originTaskId]);

	return { getStatus: getHandoffTaskStatus };
}
