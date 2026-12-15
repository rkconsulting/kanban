// How many board tasks currently have an agent turn in flight.
//
// This answers the one question a badge should: "is anything still working, or is it my turn?".
// It counts session summaries in `running`, not cards sitting in In Progress — a native Cline
// card stays `in_progress` while its agent waits in review, which is exactly the state the user
// is *not* waiting on.
//
// Synthetic sessions share the same summary map and must be excluded: the sidebar's home agent
// chat (`__home_agent__:<workspace>:<agent>`) is not a card, and a shell terminal
// (`__home_terminal__`, `__detail_terminal__:<taskId>`) reports `running` for as long as the
// process lives, so counting it would leave the badge lit forever after one terminal was opened.
import { isHomeAgentSessionId } from "@runtime-home-agent-session";

import type { RuntimeTaskSessionSummary } from "@/runtime/types";
import { isShellSessionTaskId } from "@/terminal/shell-session-task-id";

export function countRunningTaskSessions(sessions: Record<string, RuntimeTaskSessionSummary>): number {
	let runningTaskCount = 0;
	for (const [taskId, summary] of Object.entries(sessions)) {
		if (summary.state !== "running") {
			continue;
		}
		if (isHomeAgentSessionId(taskId) || isShellSessionTaskId(taskId)) {
			continue;
		}
		runningTaskCount += 1;
	}
	return runningTaskCount;
}
