// Copy for the project-memory job buttons.
//
// A memory pass that did no work still reports success, so the dialog has to
// explain the click — otherwise "Consolidate now" / "Compact now" look dead.
import type { RuntimeMemoryPushSkipReason, RuntimeProjectMemoryJobSkipReason } from "@/runtime/types";

export type ProjectMemoryJobKind = "consolidate" | "compact";

interface JobLabels {
	idle: string;
	running: string;
	/** "consolidation" / "compaction", for failure wording. */
	noun: string;
}

export const MEMORY_JOB_LABELS: Record<ProjectMemoryJobKind, JobLabels> = {
	consolidate: { idle: "Consolidate now", running: "Consolidating…", noun: "consolidation" },
	compact: { idle: "Compact now", running: "Compacting…", noun: "compaction" },
};

const SKIP_MESSAGES: Record<RuntimeProjectMemoryJobSkipReason, string> = {
	consolidation_disabled: "Auto-consolidation is turned off for this project, so nothing ran.",
	compaction_disabled: "Compaction is turned off for this project, so nothing ran.",
	no_archived_history: "No new archived activity since the last pass — nothing to consolidate yet.",
	memory_empty: "The memory file is empty, so there is nothing to compact.",
	within_size_limit: "Memory is already within its size limit — nothing to compact.",
	memory_too_small: "Memory is too small to be worth a compaction pass.",
	empty_result: "The model returned an empty result, so memory was left unchanged.",
};

export function describeMemoryJobSkip(reason: RuntimeProjectMemoryJobSkipReason | undefined): string {
	return reason ? SKIP_MESSAGES[reason] : "The pass finished without changing anything.";
}

export function describeMemoryJobSuccess(kind: ProjectMemoryJobKind, processed: number): string {
	if (kind === "compact") {
		return "Project memory compacted.";
	}
	const tasks = processed === 1 ? "1 task" : `${processed} tasks`;
	return `Consolidated ${tasks} of archived activity into project memory.`;
}

/**
 * Why Kanban could not push its own memory commit, in the user's words.
 *
 * The runtime owns the wording of the failure; this is the dialog's copy for a pass the user just
 * ran, so a memory commit that could not be settled explains itself instead of just staying local.
 */
const PUSH_SKIP_MESSAGES: Record<RuntimeMemoryPushSkipReason, string> = {
	no_base_ref: "this checkout is not on a branch that tracks a remote",
	unmerged_index: "the checkout has unresolved conflicts",
	nothing_ahead: "there is no memory commit to push",
	user_work_ahead: "the commits ahead of origin are your own work",
	fetch_failed: "origin could not be fetched",
	no_remote: "the branch has no origin counterpart yet",
	user_changes_in_checkout: "the checkout has uncommitted changes of your own",
	memory_missing: "the memory file could not be read from the checkout",
	merge_empty: "merging the two memory versions produced nothing usable",
	commit_failed: "the memory commit could not be created",
	push_rejected: "the push to origin was rejected",
	checkout_not_on_branch: "the branch is not checked out in this directory",
	checkout_dirty: "the checkout has uncommitted changes Kanban will not move over",
	checkout_not_moved: "the checkout could not be moved onto the pushed commit",
	origin_moved: "origin moved while the memory was being merged",
	lock_busy: "another Kanban operation is holding this repository",
	error: "an unexpected error occurred",
};

export function describeMemoryPushSkip(reason: RuntimeMemoryPushSkipReason): string {
	return PUSH_SKIP_MESSAGES[reason];
}
