// Domain state for a task's granted checkouts: which related repositories this task may
// write to, whether they exist, and the one action that publishes them.
//
// Granting is a user decision, which is why the toggle lives here (and only here) — an agent
// can ask, but the perimeter only widens from the UI or the CLI.
import { useCallback, useState } from "react";

import { showAppToast } from "@/components/app-toaster";
import {
	fetchLinkedCheckouts,
	publishLinkedCheckouts,
	setLinkedCheckoutEnabled,
} from "@/runtime/linked-checkouts-query";
import type { RuntimeLinkedCheckout, RuntimeLinkedCheckoutsResponse } from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";
import { useLinkedProjectsRevision } from "@/stores/linked-projects-revision-store";

export interface UseLinkedCheckoutsResult {
	linkedCheckouts: RuntimeLinkedCheckout[];
	/** Only the granted ones; the publish action covers exactly these. */
	grantedCheckouts: RuntimeLinkedCheckout[];
	isLoading: boolean;
	pendingLabel: string | null;
	isPublishing: boolean;
	setEnabled: (label: string, enabled: boolean) => Promise<void>;
	publish: (label?: string) => Promise<void>;
}

export function useLinkedCheckouts(
	workspaceId: string | null,
	taskId: string,
	enabled: boolean,
): UseLinkedCheckoutsResult {
	// A link saved from the Linked projects dialog changes what this task can be granted, and this
	// panel is not remounted by that save — so the revision is part of the query identity.
	const linkedProjectsRevision = useLinkedProjectsRevision();
	const queryFn = useCallback(
		async () => await fetchLinkedCheckouts(workspaceId, taskId),
		[workspaceId, taskId, linkedProjectsRevision],
	);
	const query = useTrpcQuery<RuntimeLinkedCheckoutsResponse>({ enabled, queryFn });
	const [pendingLabel, setPendingLabel] = useState<string | null>(null);
	const [isPublishing, setIsPublishing] = useState(false);

	const applyResponse = useCallback(
		(response: RuntimeLinkedCheckoutsResponse) => {
			query.setData(response);
		},
		[query],
	);

	const setEnabled = useCallback(
		async (label: string, nextEnabled: boolean) => {
			setPendingLabel(label);
			try {
				applyResponse(await setLinkedCheckoutEnabled(workspaceId, { taskId, label, enabled: nextEnabled }));
				showAppToast({
					intent: "success",
					message: nextEnabled
						? `Granted "${label}" to this task.`
						: `Revoked "${label}". The checkout stays on disk until the worktree is removed.`,
				});
			} catch (error) {
				showAppToast({
					intent: "danger",
					message: error instanceof Error ? error.message : String(error),
				});
			} finally {
				setPendingLabel(null);
			}
		},
		[applyResponse, taskId, workspaceId],
	);

	const publish = useCallback(
		async (label?: string) => {
			setIsPublishing(true);
			try {
				const response = await publishLinkedCheckouts(workspaceId, {
					taskId,
					...(label ? { label } : {}),
				});
				const failed = response.results.filter((result) => !result.ok);
				if (response.results.length === 0) {
					showAppToast({ intent: "none", message: "No granted checkouts to publish." });
				} else if (failed.length === 0) {
					showAppToast({
						intent: "success",
						message: `Published ${response.results.map((result) => result.label).join(", ")}.`,
					});
				} else {
					showAppToast({
						intent: "danger",
						message: failed.map((result) => `${result.label}: ${result.message ?? "publish failed"}`).join("; "),
					});
				}
				await query.refetch();
			} catch (error) {
				showAppToast({ intent: "danger", message: error instanceof Error ? error.message : String(error) });
			} finally {
				setIsPublishing(false);
			}
		},
		[query, taskId, workspaceId],
	);

	const linkedCheckouts = query.data?.linkedCheckouts ?? [];
	return {
		linkedCheckouts,
		grantedCheckouts: linkedCheckouts.filter((checkout) => checkout.enabled),
		isLoading: query.isLoading,
		pendingLabel,
		isPublishing,
		setEnabled,
		publish,
	};
}
