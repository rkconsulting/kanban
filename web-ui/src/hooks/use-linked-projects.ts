// Domain state for the project's linked projects: which registered projects it belongs with.
//
// Only the user creates and removes these (the agent may ask for a link, but the dialog is the
// one place that decides). The draft selection lives with the dialog, so this hook owns just the
// data and the save, and bumps the shared revision afterwards.
import { useCallback, useState } from "react";

import { showAppToast } from "@/components/app-toaster";
import { fetchLinkedProjects, saveLinkedProjects } from "@/runtime/linked-projects-query";
import { getRuntimeTrpcClient } from "@/runtime/trpc-client";
import type { RuntimeLinkedProject, RuntimeLinkedProjectsResponse, RuntimeProjectSummary } from "@/runtime/types";
import { useTrpcQuery } from "@/runtime/use-trpc-query";
import { bumpLinkedProjectsRevision } from "@/stores/linked-projects-revision-store";

export interface LinkedProjectSelection {
	projectId: string;
	label?: string;
}

export interface UseLinkedProjectsResult {
	linkedProjects: RuntimeLinkedProject[];
	/** Every registered project except this one, i.e. what the multiselect can offer. */
	availableProjects: RuntimeProjectSummary[];
	/** This project's handoff policy, stored beside the links and never committed. */
	handoffSettings: RuntimeLinkedProjectsResponse["handoffSettings"] | null;
	workspacePath: string | null;
	isLoading: boolean;
	isSaving: boolean;
	save: (
		selection: LinkedProjectSelection[],
		handoffSettings?: RuntimeLinkedProjectsResponse["handoffSettings"],
	) => Promise<boolean>;
}

async function fetchAvailableProjects(workspaceId: string | null): Promise<RuntimeProjectSummary[]> {
	const response = await getRuntimeTrpcClient(null).projects.list.query();
	return response.projects.filter((project) => project.id !== workspaceId);
}

export function useLinkedProjects(workspaceId: string | null, enabled: boolean): UseLinkedProjectsResult {
	const queryFn = useCallback(async () => await fetchLinkedProjects(workspaceId), [workspaceId]);
	const query = useTrpcQuery<RuntimeLinkedProjectsResponse>({ enabled: enabled && Boolean(workspaceId), queryFn });

	const projectsFn = useCallback(async () => await fetchAvailableProjects(workspaceId), [workspaceId]);
	const projectsQuery = useTrpcQuery<RuntimeProjectSummary[]>({
		enabled: enabled && Boolean(workspaceId),
		queryFn: projectsFn,
	});

	const [isSaving, setIsSaving] = useState(false);

	const save = useCallback(
		async (
			selection: LinkedProjectSelection[],
			handoffSettings?: RuntimeLinkedProjectsResponse["handoffSettings"],
		): Promise<boolean> => {
			setIsSaving(true);
			try {
				const response = await saveLinkedProjects(workspaceId, {
					links: selection,
					...(handoffSettings ? { handoffSettings } : {}),
				});
				query.setData(response);
				bumpLinkedProjectsRevision();
				showAppToast({
					intent: "success",
					message:
						response.linkedProjects.length === 0
							? "This project is no longer linked to another project."
							: `Linked projects: ${response.linkedProjects.map((link) => link.label).join(", ")}.`,
				});
				return true;
			} catch (error) {
				showAppToast({ intent: "danger", message: error instanceof Error ? error.message : String(error) });
				return false;
			} finally {
				setIsSaving(false);
			}
		},
		[query, workspaceId],
	);

	return {
		linkedProjects: query.data?.linkedProjects ?? [],
		availableProjects: projectsQuery.data ?? [],
		handoffSettings: query.data?.handoffSettings ?? null,
		workspacePath: query.data?.workspacePath ?? null,
		isLoading: query.isLoading || projectsQuery.isLoading,
		isSaving,
		save,
	};
}
