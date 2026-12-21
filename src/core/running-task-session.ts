// The one rule for "this session is a task with an agent turn in flight".
//
// Both the runtime (the sidebar's per-project and total running counts) and the web-ui ask
// this question, so the exclusions live here instead of being re-derived at each call site.
// A summary in `awaiting_review` is the state the user is *waiting on*, not work happening,
// and the synthetic sessions that share the same map — the home agent chat and the shell
// terminals — report `running` without a task being worked. A shell stays `running` for as
// long as its process lives, so counting one would leave the readout lit forever.

import { isShellSessionTaskId } from "../terminal/shell-session-task-id";
import type { RuntimeTaskSessionSummary } from "./api-contract";
import { isHomeAgentSessionId } from "./home-agent-session";

export function isRunningTaskSession(taskId: string, summary: RuntimeTaskSessionSummary): boolean {
	if (summary.state !== "running") {
		return false;
	}
	return !isHomeAgentSessionId(taskId) && !isShellSessionTaskId(taskId);
}
