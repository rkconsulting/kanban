// Startup recovery for sessions that outlived the process that ran them.
//
// A clean shutdown settles its live sessions before exiting
// (`TerminalSessionManager.settleSessionsForShutdown`). A SIGKILL, a crash or a forced exit does
// not, so `sessions.json` can still say `running` for a task nothing is running any more — the
// board would then show a spinner and a Pause button for a session that no longer exists.
//
// This settles those summaries through the one shared rule
// (`session-summary-settlement.ts`) and persists the result atomically, so every reader
// (`kanban task …`, a second runtime) sees the truth and not just this process.
import type { RuntimeTaskSessionSummary } from "../core/api-contract";
import { mutateWorkspaceState } from "../state/workspace-state";
import { settleRestartedSessionRecord } from "../terminal/session-summary-settlement";

export async function recoverRestartedWorkspaceSessions(
	workspacePath: string,
	sessions: Record<string, RuntimeTaskSessionSummary>,
): Promise<Record<string, RuntimeTaskSessionSummary>> {
	const settledInMemory = settleRestartedSessionRecord(sessions);
	if (!settledInMemory.changed) {
		return sessions;
	}
	try {
		// The mutation re-reads the record under the workspace lock, so a summary another
		// instance already settled is left alone instead of being written back stale.
		const response = await mutateWorkspaceState(workspacePath, (state) => {
			const settled = settleRestartedSessionRecord(state.sessions);
			if (!settled.changed) {
				return { board: state.board, value: null, save: false };
			}
			return { board: state.board, sessions: settled.sessions, value: null };
		});
		return response.state.sessions;
	} catch {
		// Best effort: the session still settles in memory, and the next board save persists it.
		return settledInMemory.sessions;
	}
}
