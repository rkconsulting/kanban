// Copy for the project-memory job buttons.
//
// A memory pass that did no work still reports success, so the dialog has to
// explain the click — otherwise "Consolidate now" / "Compact now" look dead.
import type { RuntimeProjectMemoryJobSkipReason } from "@/runtime/types";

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
