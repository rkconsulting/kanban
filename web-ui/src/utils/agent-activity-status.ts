// What the agent is doing right now, for the single line above the composer.
//
// Everything here comes from the session summary the runtime already broadcasts: the adapter in
// `src/cline-sdk/cline-event-adapter.ts` stamps `latestHookActivity.hookEventName` on every turn
// event, so the footer can say "Replying…" while text streams and "Using Read(src/index.ts)"
// while a tool runs instead of "Thinking..." for the whole turn. No new runtime fact is needed.
import { formatClineToolCallLabel } from "@runtime-cline-tool-call-display";
import type { RuntimeTaskSessionSummary } from "@/runtime/types";

export type AgentActivityPhase = "starting" | "thinking" | "replying" | "tool" | "compacting" | "retrying";

export interface AgentActivityStatus {
	phase: AgentActivityPhase;
	/** One line, already short enough for the footer; only a tool target can grow. */
	label: string;
}

/**
 * Resolves the footer line, or `null` when the agent is not doing anything (a resting review
 * session, an idle or failed one). Presence *is* visibility: the label and the decision to show a
 * line at all come from one place, so they cannot disagree.
 */
export function resolveAgentActivityStatus(
	summary: RuntimeTaskSessionSummary | null,
	options: { isDispatching: boolean },
): AgentActivityStatus | null {
	if (summary?.state !== "running") {
		// A send in flight is the only window where the runtime is busy but no turn is live yet:
		// on a cold thread it is rebuilding the worktree and starting the SDK host.
		return options.isDispatching ? { phase: "starting", label: "Starting session…" } : null;
	}
	const activity = summary.latestHookActivity;
	switch (activity?.hookEventName) {
		case "assistant_delta":
			return { phase: "replying", label: "Replying…" };
		case "tool_call":
			return {
				phase: "tool",
				label: resolveToolLabel(activity.activityText, activity.toolName, activity.toolInputSummary),
			};
		case "auto_compaction":
			return { phase: "compacting", label: "Compacting context…" };
		case "agent_error":
			// The adapter writes "Agent error: …" only for a terminal failure; a running one is a
			// retry. The transcript note already carries the detail, so the line stays short.
			return { phase: "retrying", label: "Retrying after an error…" };
		default:
			// A fresh turn (`turn_start`), a finished tool (`tool_result`) and anything
			// unrecognised all mean the same thing: the model is being called for the next step.
			return { phase: "thinking", label: "Thinking…" };
	}
}

/**
 * The adapter's own `activityText` is what the board card shows for the same tool call, so
 * reusing it keeps the two surfaces from describing one call differently — and it already
 * carries the target ("Using Read(src/index.ts)").
 */
function resolveToolLabel(
	activityText: string | null | undefined,
	toolName: string | null | undefined,
	toolInputSummary: string | null | undefined,
): string {
	const text = toSingleLine(activityText);
	if (text?.startsWith("Using ")) {
		return text;
	}
	return `Using ${formatClineToolCallLabel(toolName, toolInputSummary)}`;
}

function toSingleLine(value: string | null | undefined): string | null {
	const text = value?.replace(/\s+/g, " ").trim();
	return text ? text : null;
}
