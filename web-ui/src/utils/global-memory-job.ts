// User-facing wording for the global memory job outcomes.
//
// A pass that did no work has to say why: "Consolidate now" that silently does
// nothing is indistinguishable from a dead button. The same rule covers the
// shorthand editor, whose failures used to be printed in the section footer —
// far below the button that was clicked.
import { showAppToast } from "@/components/app-toaster";
import type { RuntimeGlobalMemoryJobResponse } from "@/runtime/types";

export type GlobalMemoryJobKind = "consolidate" | "compact";

export function describeGlobalMemoryJobSkip(skipped: RuntimeGlobalMemoryJobResponse["skipped"] | undefined): string {
	switch (skipped) {
		case "consolidation_disabled":
			return "Auto-consolidation is turned off.";
		case "compaction_disabled":
			return "Compaction is turned off.";
		case "no_project_memory":
			return "No project has memory yet, so there is nothing to fold in.";
		case "unchanged_inputs":
			return "Every project memory is already folded in.";
		case "memory_empty":
			return "Global memory is empty.";
		case "within_size_limit":
			return "Global memory is inside its size budget.";
		case "memory_too_small":
			return "Global memory is too small to be worth a model call.";
		case "shorthand_table_lost":
			return "The rewrite would have dropped a shorthand, so it was refused.";
		case "empty_result":
			return "The model returned nothing, so memory was left alone.";
		default:
			return "Nothing to do.";
	}
}

export const GLOBAL_MEMORY_JOB_LABELS = {
	consolidate: { idle: "Consolidate now", running: "Consolidating…" },
	compact: { idle: "Compact now", running: "Compacting…" },
} as const;

/** A failed pass and a pass that did nothing are both reported, never swallowed. */
export function toastGlobalMemoryJob(kind: GlobalMemoryJobKind, result: RuntimeGlobalMemoryJobResponse): void {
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

export function describeMemoryError(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
