import type { RuntimeTaskSessionSummary } from "../core/api-contract";
import { listWorkspaceIndexEntries, mutateWorkspaceState } from "../state/workspace-state";
import { removeTaskWorktreeSetupLock } from "../workspace/task-worktree";
import type { WorkspaceRegistry } from "./workspace-registry";

export interface RuntimeShutdownCoordinatorDependencies {
	workspaceRegistry: Pick<WorkspaceRegistry, "listManagedWorkspaces">;
	warn: (message: string) => void;
	closeRuntimeServer: () => Promise<void>;
	skipSessionCleanup?: boolean;
}

/**
 * Persists the summaries `settleSessionsForShutdown` produced.
 *
 * The write runs under the workspace lock and re-reads the record first, so a summary that
 * another reader or instance already advanced is never replaced with an older one.
 */
async function persistSettledSessions(workspacePath: string, summaries: RuntimeTaskSessionSummary[]): Promise<void> {
	const settledByTaskId = new Map(summaries.map((summary) => [summary.taskId, summary]));
	await mutateWorkspaceState(workspacePath, (state) => {
		const nextSessions = {
			...state.sessions,
		};
		let changed = false;
		for (const [taskId, summary] of settledByTaskId) {
			const current = nextSessions[taskId];
			if (current && current.updatedAt > summary.updatedAt) {
				continue;
			}
			nextSessions[taskId] = summary;
			changed = true;
		}
		if (!changed) {
			return {
				board: state.board,
				value: null,
				save: false,
			};
		}
		return {
			board: state.board,
			sessions: nextSessions,
			value: null,
		};
	});
}

async function cleanupTaskWorktreeSetupLocks(
	repoPaths: Iterable<string>,
	warn: (message: string) => void,
): Promise<void> {
	await Promise.all(
		Array.from(new Set(repoPaths)).map(async (repoPath) => {
			try {
				await removeTaskWorktreeSetupLock(repoPath);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				warn(`Could not remove task worktree setup lock for ${repoPath} during shutdown cleanup. ${message}`);
			}
		}),
	);
}

export async function shutdownRuntimeServer(deps: RuntimeShutdownCoordinatorDependencies): Promise<void> {
	if (deps.skipSessionCleanup) {
		await deps.closeRuntimeServer();
		return;
	}

	const managedWorkspacePaths = new Set<string>();
	const settledByWorkspace: Array<{
		workspacePath: string;
		summaries: RuntimeTaskSessionSummary[];
	}> = [];

	for (const { workspacePath, terminalManager } of deps.workspaceRegistry.listManagedWorkspaces()) {
		// A restart is not a session death. Stop whatever is running and settle those summaries
		// for a world where nothing runs — then leave every card, its column and its worktree
		// exactly where the user left it, so open tasks keep their status across runs.
		// `interrupted` stays reserved for deliberate stops: the board answers it by moving the
		// card to Done, which is the opposite of what a restart should do.
		const settled = terminalManager.settleSessionsForShutdown();
		if (!workspacePath) {
			continue;
		}
		managedWorkspacePaths.add(workspacePath);
		if (settled.length > 0) {
			settledByWorkspace.push({
				workspacePath,
				summaries: settled,
			});
		}
	}

	await Promise.all(
		settledByWorkspace.map(async (workspace) => {
			try {
				await persistSettledSessions(workspace.workspacePath, workspace.summaries);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				deps.warn(`Could not persist settled task sessions for ${workspace.workspacePath}. ${message}`);
			}
		}),
	);

	await deps.closeRuntimeServer();

	const indexedWorkspaces = await listWorkspaceIndexEntries();
	// Indexed workspaces that this runtime does not manage belong to another Kanban instance (or
	// to a previous run). Their cards, sessions and worktrees are left untouched: interrupting or
	// trashing them from here destroyed another instance's live tasks. Only the setup locks are
	// cleared for them, which is safe for any workspace.
	await cleanupTaskWorktreeSetupLocks(
		[...managedWorkspacePaths, ...indexedWorkspaces.map((workspace) => workspace.repoPath)],
		deps.warn,
	);
}
