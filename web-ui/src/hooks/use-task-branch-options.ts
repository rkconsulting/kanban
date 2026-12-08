import { useMemo } from "react";

import type { RuntimeGitRepositoryInfo } from "@/runtime/types";

interface TaskBranchOption {
	value: string;
	label: string;
}

interface UseTaskBranchOptionsInput {
	workspaceGit: RuntimeGitRepositoryInfo | null;
	/** The project's stored default base ref, as configured. */
	defaultBaseRef?: string | null;
}

interface UseTaskBranchOptionsResult {
	createTaskBranchOptions: TaskBranchOption[];
	/** Ref new tasks start from: the stored default when it still exists, else the current branch. */
	defaultTaskBranchRef: string;
	/**
	 * The stored default when the repository no longer has that branch, else "". New tasks fall back
	 * to the current branch and the picker says why, instead of offering a ref git cannot resolve.
	 */
	missingDefaultBaseRef: string;
}

export function useTaskBranchOptions({
	workspaceGit,
	defaultBaseRef,
}: UseTaskBranchOptionsInput): UseTaskBranchOptionsResult {
	const createTaskBranchOptions = useMemo(() => {
		if (!workspaceGit) {
			return [] as TaskBranchOption[];
		}

		const options: TaskBranchOption[] = [];
		const seen = new Set<string>();
		const append = (value: string | null, labelSuffix?: string) => {
			if (!value || seen.has(value)) {
				return;
			}
			seen.add(value);
			options.push({
				value,
				label: labelSuffix ? `${value} ${labelSuffix}` : value,
			});
		};

		append(workspaceGit.currentBranch, "(current)");
		const mainCandidate = workspaceGit.branches.includes("main") ? "main" : workspaceGit.defaultBranch;
		append(mainCandidate, mainCandidate && mainCandidate !== workspaceGit.currentBranch ? "(default)" : undefined);
		for (const branch of workspaceGit.branches) {
			append(branch);
		}
		append(workspaceGit.defaultBranch, workspaceGit.defaultBranch ? "(default)" : undefined);

		return options;
	}, [workspaceGit]);

	const configuredDefaultBaseRef = (defaultBaseRef ?? "").trim();
	const isConfiguredDefaultBaseRefAvailable =
		configuredDefaultBaseRef.length > 0 &&
		createTaskBranchOptions.some((option) => option.value === configuredDefaultBaseRef);
	// Only report a missing default once there are branches to judge against: an empty list means the
	// repository info has not loaded yet, not that every branch is gone.
	const missingDefaultBaseRef =
		configuredDefaultBaseRef.length > 0 && createTaskBranchOptions.length > 0 && !isConfiguredDefaultBaseRefAvailable
			? configuredDefaultBaseRef
			: "";

	const defaultTaskBranchRef = useMemo(() => {
		if (!workspaceGit) {
			return "";
		}
		if (isConfiguredDefaultBaseRefAvailable) {
			return configuredDefaultBaseRef;
		}
		return workspaceGit.currentBranch ?? workspaceGit.defaultBranch ?? createTaskBranchOptions[0]?.value ?? "";
	}, [configuredDefaultBaseRef, createTaskBranchOptions, isConfiguredDefaultBaseRefAvailable, workspaceGit]);

	return {
		createTaskBranchOptions,
		defaultTaskBranchRef,
		missingDefaultBaseRef,
	};
}
