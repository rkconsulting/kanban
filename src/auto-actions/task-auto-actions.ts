// Turn-end automation that has to see every project, not just the open one.
//
// The browser used to run auto-review itself (`useReviewAutoActions`), so a card finished in a
// project the user was not looking at only moved on once that project was opened. The runtime is
// the one place that sees every workspace's session summaries all the time, so the trigger lives
// here: a summary settling into `awaiting_review` — including the settle a successful land writes
// from inside Kanban — is enough to decide and act.
//
// Two rules keep it honest. It reads the card from the board (the policy is the card's, never a
// runtime guess), and everything it does is visible afterwards: a fired action is a normal agent
// turn in the transcript, and a card move is a board write the next snapshot shows.
import type { ClineTaskSessionService } from "../cline-sdk/cline-task-session-service";
import type { RuntimeConfigState } from "../config/runtime-config";
import type { RuntimeBoardCard, RuntimeTaskSessionSummary } from "../core/api-contract";
import { isHomeAgentSessionId } from "../core/home-agent-session";
import { reportRuntimeWarning } from "../core/runtime-logger";
import { loadWorkspaceState } from "../state/workspace-state";
import type { TerminalSessionManager } from "../terminal/session-manager";
import { isShellSessionTaskId } from "../terminal/shell-session-task-id";
import { getGitSyncSummary } from "../workspace/git-sync";
import { deleteTaskWorktree, getTaskWorkspacePathInfo } from "../workspace/task-worktree";
import { deliverReviewGitAction } from "./review-action-delivery";
import { planReviewAutoAction, type ReviewAutoActionMode, reviewAutoActionKey } from "./review-auto-action";
import { moveTaskToDone as moveTaskToDoneInProject } from "./task-done-transition";

/**
 * Long enough for the turn that produced the review to finish unwinding. A prompt delivered while
 * the run is still aborting is dropped, which would silently lose the action.
 */
const REVIEW_AUTO_ACTION_DELAY_MS = 750;

export interface TaskAutoActionsWorkspaceScope {
	workspaceId: string;
	workspacePath: string;
}

export interface TaskAutoActionsDependencies {
	getClineTaskSessionService: (scope: TaskAutoActionsWorkspaceScope) => Promise<ClineTaskSessionService>;
	getTerminalManager: (scope: TaskAutoActionsWorkspaceScope) => Promise<TerminalSessionManager>;
	getWorkspacePath: (workspaceId: string) => string | null;
	loadRuntimeConfig: () => Promise<RuntimeConfigState | null>;
	/** Tells the browser the board changed (a card moved on its own). */
	broadcastWorkspaceStateUpdated: (workspaceId: string, workspacePath: string) => void;
	broadcastProjectsUpdated: (workspaceId: string) => void;
}

export interface TaskAutoActions {
	noteSessionSummary: (workspaceId: string, summary: RuntimeTaskSessionSummary) => void;
	disposeWorkspace: (workspaceId: string) => void;
	/** Awaits the actions already scheduled; tests use it instead of sleeping. */
	flush: () => Promise<void>;
}

export function findBoardCard(
	board: Awaited<ReturnType<typeof loadWorkspaceState>>["board"],
	taskId: string,
): RuntimeBoardCard | null {
	for (const column of board.columns) {
		const card = column.cards.find((candidate) => candidate.id === taskId);
		if (card) {
			return card;
		}
	}
	return null;
}

export function createTaskAutoActions(deps: TaskAutoActionsDependencies): TaskAutoActions {
	/** Cards whose git action was fired and whose turn has not settled yet. */
	const armedModeByTaskId = new Map<string, ReviewAutoActionMode>();
	/** The review each task was last decided for, so a re-emitted summary cannot act twice. */
	const decidedKeyByTaskId = new Map<string, string>();
	const pendingByTaskId = new Map<
		string,
		{ timer: NodeJS.Timeout; scope: TaskAutoActionsWorkspaceScope; summary: RuntimeTaskSessionSummary }
	>();
	const inFlightTaskIds = new Set<string>();
	const inFlightPromises = new Set<Promise<void>>();
	/**
	 * Tasks this run has already seen once. A summary hydrated at startup arrives carrying the turn
	 * a previous run handled, and acting on it would move a review nobody watched — the same rule
	 * auto-continue follows. A turn that really runs now is preceded by its `running` summary, so
	 * only a card this run watched work is ever acted on.
	 */
	const adoptedTaskIds = new Set<string>();

	const probeChangedFiles = async (workspacePath: string, taskId: string, baseRef: string): Promise<number | null> => {
		try {
			const pathInfo = await getTaskWorkspacePathInfo({ cwd: workspacePath, taskId, baseRef });
			if (!pathInfo.exists) {
				return null;
			}
			return (await getGitSyncSummary(pathInfo.path)).changedFiles;
		} catch {
			return null;
		}
	};

	/** One agent turn carrying the card's configured git action. */
	const sendGitAction = async (input: {
		scope: TaskAutoActionsWorkspaceScope;
		service: ClineTaskSessionService;
		taskId: string;
		baseRef: string;
		mode: ReviewAutoActionMode;
	}): Promise<boolean> => {
		const [config, terminalManager] = await Promise.all([
			deps.loadRuntimeConfig().catch(() => null),
			deps.getTerminalManager(input.scope),
		]);
		return await deliverReviewGitAction({
			service: input.service,
			terminalManager,
			taskId: input.taskId,
			baseRef: input.baseRef,
			mode: input.mode,
			config,
		});
	};

	/** A card auto-review moves on is Done: the card moves, its session stops, its worktree goes. */
	const moveTaskToDone = async (scope: TaskAutoActionsWorkspaceScope, taskId: string): Promise<boolean> => {
		const moved = await moveTaskToDoneInProject({
			workspacePath: scope.workspacePath,
			taskId,
			deps: {
				stopSession: async (candidateTaskId) => {
					const service = await deps.getClineTaskSessionService(scope);
					if (await service.stopTaskSession(candidateTaskId)) {
						return;
					}
					const terminalManager = await deps.getTerminalManager(scope);
					terminalManager.stopTaskSession(candidateTaskId);
				},
				deleteWorktree: deleteTaskWorktree,
				onCleanupError: (message) =>
					reportRuntimeWarning(`Auto-review could not finish task ${taskId}: ${message}`),
			},
		});
		if (!moved) {
			return false;
		}
		deps.broadcastWorkspaceStateUpdated(scope.workspaceId, scope.workspacePath);
		deps.broadcastProjectsUpdated(scope.workspaceId);
		return true;
	};

	const evaluate = async (
		scope: TaskAutoActionsWorkspaceScope,
		taskId: string,
		lastSummary: RuntimeTaskSessionSummary,
	): Promise<void> => {
		if (inFlightTaskIds.has(taskId)) {
			return;
		}
		inFlightTaskIds.add(taskId);
		try {
			const service = await deps.getClineTaskSessionService(scope);
			// The freshest summary wins: the turn that produced this review may have settled further
			// while the action waited out its delay.
			const summary = service.getSummary(taskId) ?? lastSummary;
			if (summary.state !== "awaiting_review") {
				return;
			}
			const key = reviewAutoActionKey(summary);
			if (decidedKeyByTaskId.get(taskId) === key) {
				return;
			}
			const state = await loadWorkspaceState(scope.workspacePath);
			const card = findBoardCard(state.board, taskId);
			if (!card) {
				return;
			}
			const armedMode = armedModeByTaskId.get(taskId) ?? null;
			// Only a successful land settles the question without looking at the worktree; a failed or
			// conflicted one leaves work behind that the card's action still has to land.
			const landDecides = summary.lastLand?.outcome === "landed" || summary.lastLand?.outcome === "nothing-to-do";
			const needsProbe = card.autoReviewEnabled === true && !landDecides;
			const changedFiles = needsProbe ? await probeChangedFiles(scope.workspacePath, taskId, card.baseRef) : null;
			const plan = planReviewAutoAction({ card, summary, changedFiles, armedMode });
			if (plan.kind === "none") {
				// A settled decision is remembered; "wait for the turn to settle" is not, so the next
				// summary of that same review gets another look.
				if (plan.reason !== "awaiting_action") {
					decidedKeyByTaskId.set(taskId, key);
				}
				return;
			}
			if (plan.kind === "git-action") {
				const sent = await sendGitAction({
					scope,
					service,
					taskId,
					baseRef: card.baseRef,
					mode: plan.action,
				});
				if (sent) {
					armedModeByTaskId.set(taskId, plan.action);
					decidedKeyByTaskId.set(taskId, key);
				}
				return;
			}
			if (await moveTaskToDone(scope, taskId)) {
				decidedKeyByTaskId.set(taskId, key);
				armedModeByTaskId.delete(taskId);
			}
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			reportRuntimeWarning(`Auto-review failed for task ${taskId}: ${message}`);
		} finally {
			inFlightTaskIds.delete(taskId);
		}
	};

	const track = (promise: Promise<void>): Promise<void> => {
		inFlightPromises.add(promise);
		void promise.finally(() => inFlightPromises.delete(promise));
		return promise;
	};

	const schedule = (scope: TaskAutoActionsWorkspaceScope, summary: RuntimeTaskSessionSummary): void => {
		const existing = pendingByTaskId.get(summary.taskId);
		if (existing) {
			clearTimeout(existing.timer);
		}
		const timer = setTimeout(() => {
			pendingByTaskId.delete(summary.taskId);
			void evaluate(scope, summary.taskId, summary);
		}, REVIEW_AUTO_ACTION_DELAY_MS);
		timer.unref();
		pendingByTaskId.set(summary.taskId, { timer, scope, summary });
	};

	/** Run everything scheduled now instead of waiting out the delay. */
	const runPendingNow = async (): Promise<void> => {
		const pending = Array.from(pendingByTaskId.entries());
		pendingByTaskId.clear();
		for (const [taskId, entry] of pending) {
			clearTimeout(entry.timer);
			await track(evaluate(entry.scope, taskId, entry.summary));
		}
	};

	return {
		noteSessionSummary: (workspaceId, summary) => {
			if (!adoptedTaskIds.has(summary.taskId)) {
				adoptedTaskIds.add(summary.taskId);
				return;
			}
			if (summary.state !== "awaiting_review") {
				return;
			}
			// A home agent chat and a shell terminal share the summary stream but are not cards.
			if (isHomeAgentSessionId(summary.taskId) || isShellSessionTaskId(summary.taskId)) {
				return;
			}
			const workspacePath = deps.getWorkspacePath(workspaceId);
			if (!workspacePath) {
				return;
			}
			schedule({ workspaceId, workspacePath }, summary);
		},
		disposeWorkspace: (workspaceId) => {
			for (const [taskId, entry] of pendingByTaskId) {
				if (entry.scope.workspaceId !== workspaceId) {
					continue;
				}
				clearTimeout(entry.timer);
				pendingByTaskId.delete(taskId);
				armedModeByTaskId.delete(taskId);
				decidedKeyByTaskId.delete(taskId);
			}
		},
		flush: async () => {
			await runPendingNow();
			await Promise.allSettled(Array.from(inFlightPromises));
		},
	};
}
