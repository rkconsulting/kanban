import { TRPCError } from "@trpc/server";
import type { ClineTaskSessionService } from "../cline-sdk/cline-task-session-service";
import { loadGlobalRuntimeConfig } from "../config/runtime-config";
import type {
	RuntimeBaseBranchSyncResponse,
	RuntimeBranchReconcileWorktreeAbortResponse,
	RuntimeBranchReconcileWorktreeLandResponse,
	RuntimeBranchReconcileWorktreePrepareResponse,
	RuntimeGitCheckoutResponse,
	RuntimeGitDiscardResponse,
	RuntimeGitSummaryResponse,
	RuntimeGitSyncAction,
	RuntimeGitSyncResponse,
	RuntimeLinkedCheckoutPublishResponse,
	RuntimeLinkedCheckoutPublishResult,
	RuntimeLinkedCheckoutsResponse,
	RuntimeLinkedProjectsResponse,
	RuntimeTaskLandResponse,
	RuntimeTaskLandStatusResponse,
	RuntimeTaskSessionSummary,
	RuntimeWorkspaceChangesMode,
	RuntimeWorkspaceFileSearchResponse,
	RuntimeWorkspaceStateResponse,
} from "../core/api-contract";
import {
	parseBaseBranchReconcileRequest,
	parseBaseBranchSyncRequest,
	parseGitCheckoutRequest,
	parseTaskLandRequest,
	parseTaskLandStatusRequest,
	parseWorktreeDeleteRequest,
	parseWorktreeEnsureRequest,
} from "../core/api-validation";
import { overlayLiveSessionSummaries } from "../core/session-summary-overlay";
import {
	invalidateGitRepositoryInfo,
	listWorkspaceIndexEntries,
	loadWorkspaceBoardById,
	loadWorkspaceContext,
	saveWorkspaceState,
	WorkspaceStateConflictError,
} from "../state/workspace-state";
import type { TerminalSessionManager } from "../terminal/session-manager";
import { runBaseBranchAutosync } from "../workspace/base-branch-autosync";
import { reconcileBaseBranchDivergence } from "../workspace/base-branch-reconcile";
import { landBranchReconcileWorktree } from "../workspace/base-branch-reconcile-land";
import { prepareBranchReconcileWorktree, removeReconcileWorktree } from "../workspace/base-branch-reconcile-worktree";
import { syncBaseBranchCheckout } from "../workspace/base-branch-sync";
import {
	createEmptyWorkspaceChangesResponse,
	getWorkspaceChanges,
	getWorkspaceChangesBetweenRefs,
	getWorkspaceChangesFromRef,
} from "../workspace/get-workspace-changes";
import { getCommitDiff, getGitLog, getGitRefs } from "../workspace/git-history";
import { discardGitChanges, getGitSyncSummary, runGitCheckoutAction, runGitSyncAction } from "../workspace/git-sync";
import { setLinkedCheckoutOptIn } from "../workspace/linked-checkout-optins";
import { normalizeLinkedCheckoutLabel } from "../workspace/linked-checkout-paths";
import { materializeLinkedCheckout } from "../workspace/linked-checkout-provisioning";
import { publishLinkedCheckout } from "../workspace/linked-checkout-publish";
import { getLinkedCheckoutStatuses, resolveLinkedCheckoutGrants } from "../workspace/linked-checkouts";
import {
	buildLinkedProjectLinks,
	readLinkedProjectHandoffSettings,
	resolveLinkedProjectLinks,
	writeLinkedProjectLinks,
} from "../workspace/linked-project-links";
import { searchWorkspaceFiles } from "../workspace/search-workspace-files";
import { landTaskWork } from "../workspace/task-land";
import { buildTaskLandCommitSubject } from "../workspace/task-land-message";
import { recordTaskLandResult } from "../workspace/task-land-result-store";
import { probeTaskLandStatus } from "../workspace/task-land-status";
import {
	deleteTaskWorktree,
	ensureTaskWorktreeIfDoesntExist,
	getTaskWorkspaceInfo,
	getTaskWorktreePath,
	resolveTaskCwd,
} from "../workspace/task-worktree";
import type { RuntimeTrpcContext } from "./app-router";

export interface CreateWorkspaceApiDependencies {
	ensureTerminalManagerForWorkspace: (workspaceId: string, repoPath: string) => Promise<TerminalSessionManager>;
	getScopedClineTaskSessionService: (scope: {
		workspaceId: string;
		workspacePath: string;
	}) => Promise<ClineTaskSessionService>;
	broadcastRuntimeWorkspaceStateUpdated: (workspaceId: string, workspacePath: string) => Promise<void> | void;
	broadcastRuntimeProjectsUpdated: (preferredCurrentProjectId: string | null) => Promise<void> | void;
	buildWorkspaceStateSnapshot: (workspaceId: string, workspacePath: string) => Promise<RuntimeWorkspaceStateResponse>;
}

function normalizeOptionalTaskWorkspaceScopeInput(
	input: { taskId: string; baseRef: string } | null,
): { taskId: string; baseRef: string } | null {
	if (!input) {
		return null;
	}
	const taskId = input.taskId.trim();
	const baseRef = input.baseRef.trim();
	if (!taskId || !baseRef) {
		throw new Error("baseRef query parameter requires taskId.");
	}
	return {
		taskId,
		baseRef,
	};
}

function normalizeRequiredTaskWorkspaceScopeInput(input: {
	taskId: string;
	baseRef: string;
	mode?: RuntimeWorkspaceChangesMode;
}): {
	taskId: string;
	baseRef: string;
	mode: RuntimeWorkspaceChangesMode;
} {
	const taskId = input.taskId.trim();
	const baseRef = input.baseRef.trim();
	if (!taskId) {
		throw new Error("Missing taskId query parameter.");
	}
	if (!baseRef) {
		throw new Error("Missing baseRef query parameter.");
	}
	const mode: RuntimeWorkspaceChangesMode = input.mode ?? "working_copy";
	return {
		taskId,
		baseRef,
		mode,
	};
}

function isActiveTaskSessionState(summary: RuntimeTaskSessionSummary | null): boolean {
	return summary?.state === "running" || summary?.state === "awaiting_review";
}

function selectLastTurnSummary(
	terminalSummary: RuntimeTaskSessionSummary | null,
	clineSummary: RuntimeTaskSessionSummary | null,
): RuntimeTaskSessionSummary | null {
	if (!terminalSummary) {
		return clineSummary;
	}
	if (!clineSummary) {
		return terminalSummary;
	}
	const terminalIsActive = isActiveTaskSessionState(terminalSummary);
	const clineIsActive = isActiveTaskSessionState(clineSummary);
	if (terminalIsActive !== clineIsActive) {
		return clineIsActive ? clineSummary : terminalSummary;
	}
	if (terminalSummary.updatedAt !== clineSummary.updatedAt) {
		return terminalSummary.updatedAt > clineSummary.updatedAt ? terminalSummary : clineSummary;
	}
	if (clineSummary.agentId === "cline" && terminalSummary.agentId !== "cline") {
		return clineSummary;
	}
	return terminalSummary;
}

function createEmptyGitSummaryErrorResponse(error: unknown): RuntimeGitSummaryResponse {
	const message = error instanceof Error ? error.message : String(error);
	return {
		ok: false,
		summary: {
			currentBranch: null,
			upstreamBranch: null,
			changedFiles: 0,
			additions: 0,
			deletions: 0,
			aheadCount: 0,
			behindCount: 0,
		},
		error: message,
	};
}

function createEmptyGitSyncErrorResponse(action: RuntimeGitSyncAction, error: unknown): RuntimeGitSyncResponse {
	const message = error instanceof Error ? error.message : String(error);
	return {
		ok: false,
		action,
		summary: {
			currentBranch: null,
			upstreamBranch: null,
			changedFiles: 0,
			additions: 0,
			deletions: 0,
			aheadCount: 0,
			behindCount: 0,
		},
		output: "",
		error: message,
	};
}

function createEmptyGitCheckoutErrorResponse(error: unknown): RuntimeGitCheckoutResponse {
	const message = error instanceof Error ? error.message : String(error);
	return {
		ok: false,
		branch: "",
		summary: {
			currentBranch: null,
			upstreamBranch: null,
			changedFiles: 0,
			additions: 0,
			deletions: 0,
			aheadCount: 0,
			behindCount: 0,
		},
		output: "",
		error: message,
	};
}

function createEmptyGitDiscardErrorResponse(error: unknown): RuntimeGitDiscardResponse {
	const message = error instanceof Error ? error.message : String(error);
	return {
		ok: false,
		summary: {
			currentBranch: null,
			upstreamBranch: null,
			changedFiles: 0,
			additions: 0,
			deletions: 0,
			aheadCount: 0,
			behindCount: 0,
		},
		output: "",
		error: message,
	};
}

function isMissingTaskWorktreeError(error: unknown): boolean {
	if (!(error instanceof Error)) {
		return false;
	}
	return error.message.startsWith("Task worktree not found for task ");
}

/** The board card a land needs: its base branch and the title a commit message falls back to. */
async function readTaskCard(
	workspaceId: string,
	taskId: string,
): Promise<{ baseRef: string | null; title: string | null; prompt: string | null }> {
	const board = await loadWorkspaceBoardById(workspaceId).catch(() => null);
	if (!board) {
		return { baseRef: null, title: null, prompt: null };
	}
	for (const column of board.columns) {
		for (const card of column.cards) {
			if (card.id === taskId) {
				return {
					baseRef: card.baseRef.trim() || null,
					title: card.title ?? null,
					prompt: card.prompt,
				};
			}
		}
	}
	return { baseRef: null, title: null, prompt: null };
}

export function createWorkspaceApi(deps: CreateWorkspaceApiDependencies): RuntimeTrpcContext["workspaceApi"] {
	return {
		loadGitSummary: async (workspaceScope, input) => {
			try {
				const taskScope = normalizeOptionalTaskWorkspaceScopeInput(input);
				let summaryCwd = workspaceScope.workspacePath;
				if (taskScope) {
					summaryCwd = await resolveTaskCwd({
						cwd: workspaceScope.workspacePath,
						taskId: taskScope.taskId,
						baseRef: taskScope.baseRef,
						ensure: false,
					});
				}
				const summary = await getGitSyncSummary(summaryCwd);
				return {
					ok: true,
					summary,
				} satisfies RuntimeGitSummaryResponse;
			} catch (error) {
				return createEmptyGitSummaryErrorResponse(error);
			}
		},
		runGitSyncAction: async (workspaceScope, input) => {
			try {
				return await runGitSyncAction({
					cwd: workspaceScope.workspacePath,
					action: input.action,
				});
			} catch (error) {
				return createEmptyGitSyncErrorResponse(input.action, error);
			}
		},
		checkoutGitBranch: async (workspaceScope, input) => {
			try {
				const body = parseGitCheckoutRequest(input);
				const response = await runGitCheckoutAction({
					cwd: workspaceScope.workspacePath,
					branch: body.branch,
				});
				if (response.ok) {
					invalidateGitRepositoryInfo(workspaceScope.workspacePath);
					void deps.broadcastRuntimeWorkspaceStateUpdated(
						workspaceScope.workspaceId,
						workspaceScope.workspacePath,
					);
				}
				return response;
			} catch (error) {
				return createEmptyGitCheckoutErrorResponse(error);
			}
		},
		discardGitChanges: async (workspaceScope, input) => {
			try {
				const taskScope = normalizeOptionalTaskWorkspaceScopeInput(input);
				let discardCwd = workspaceScope.workspacePath;
				if (taskScope) {
					discardCwd = await resolveTaskCwd({
						cwd: workspaceScope.workspacePath,
						taskId: taskScope.taskId,
						baseRef: taskScope.baseRef,
						ensure: false,
					});
				}
				const response = await discardGitChanges({
					cwd: discardCwd,
				});
				if (response.ok) {
					void deps.broadcastRuntimeWorkspaceStateUpdated(
						workspaceScope.workspaceId,
						workspaceScope.workspacePath,
					);
				}
				return response;
			} catch (error) {
				return createEmptyGitDiscardErrorResponse(error);
			}
		},
		loadChanges: async (workspaceScope, input) => {
			const normalizedInput = normalizeRequiredTaskWorkspaceScopeInput(input);
			let taskCwd: string;
			try {
				taskCwd = await resolveTaskCwd({
					cwd: workspaceScope.workspacePath,
					taskId: normalizedInput.taskId,
					baseRef: normalizedInput.baseRef,
					ensure: false,
				});
			} catch (error) {
				if (!isMissingTaskWorktreeError(error)) {
					throw error;
				}
				return await createEmptyWorkspaceChangesResponse(workspaceScope.workspacePath);
			}
			if (normalizedInput.mode === "last_turn") {
				const terminalManager = await deps.ensureTerminalManagerForWorkspace(
					workspaceScope.workspaceId,
					workspaceScope.workspacePath,
				);
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				const summary = selectLastTurnSummary(
					terminalManager.getSummary(normalizedInput.taskId),
					clineTaskSessionService.getSummary(normalizedInput.taskId),
				);
				const fromCheckpoint = summary?.previousTurnCheckpoint;
				const toCheckpoint = summary?.latestTurnCheckpoint;
				if (!toCheckpoint) {
					return await createEmptyWorkspaceChangesResponse(taskCwd);
				}
				if (summary?.state === "running" || !fromCheckpoint) {
					return await getWorkspaceChangesFromRef({
						cwd: taskCwd,
						fromRef: toCheckpoint.commit,
					});
				}
				return await getWorkspaceChangesBetweenRefs({
					cwd: taskCwd,
					fromRef: fromCheckpoint.commit,
					toRef: toCheckpoint.commit,
				});
			}
			return await getWorkspaceChanges(taskCwd);
		},
		ensureWorktree: async (workspaceScope, input) => {
			const body = parseWorktreeEnsureRequest(input);
			return await ensureTaskWorktreeIfDoesntExist({
				cwd: workspaceScope.workspacePath,
				taskId: body.taskId,
				baseRef: body.baseRef,
			});
		},
		syncBaseBranch: async (workspaceScope, input): Promise<RuntimeBaseBranchSyncResponse> => {
			const body = parseBaseBranchSyncRequest(input);
			// Default to the branch the workspace is on, so callers never need to know it.
			const context = await loadWorkspaceContext(workspaceScope.workspacePath).catch(() => null);
			const response = await syncBaseBranchCheckout({
				repoPath: workspaceScope.workspacePath,
				baseRef: body.baseRef ?? context?.git.currentBranch ?? "",
			});
			const summary = await getGitSyncSummary(workspaceScope.workspacePath).catch(() => null);
			return {
				...response,
				summary,
			};
		},
		landTask: async (workspaceScope, input): Promise<RuntimeTaskLandResponse> => {
			const body = parseTaskLandRequest(input);
			const [context, config] = await Promise.all([
				loadWorkspaceContext(workspaceScope.workspacePath).catch(() => null),
				loadGlobalRuntimeConfig().catch(() => null),
			]);
			// The card owns the branch its work belongs on; the workspace's current branch is only
			// the fallback, because a task created from another branch would otherwise land in the
			// wrong place.
			const taskCard = await readTaskCard(workspaceScope.workspaceId, body.taskId);
			const baseRef = taskCard.baseRef ?? context?.git.currentBranch ?? "";
			const worktreePath = getTaskWorktreePath(workspaceScope.workspacePath, body.taskId);
			const response = await landTaskWork({
				taskId: body.taskId,
				worktreePath,
				repoPath: workspaceScope.workspacePath,
				baseRef,
				autoRebase: config?.landAutoRebase ?? true,
				// The checkout is kept current here, in the runtime, so a land in a project nobody is
				// looking at leaves that checkout up to date and settles Kanban's own memory commits.
				autoRebaseDivergedBranch: config?.autoRebaseDivergedBranch ?? false,
				autoRebaseMemoryOnlyDivergence: config?.autoRebaseMemoryOnlyDivergence ?? true,
				...(body.abort ? { abort: true } : {}),
				...(body.branch ? { targetBranch: body.branch } : {}),
				// The agent writes the message. The fallback describes the task, never the task id.
				message:
					body.message ??
					buildTaskLandCommitSubject({
						taskId: body.taskId,
						title: taskCard.title,
						prompt: taskCard.prompt,
					}),
			});
			// Recorded before returning, so a caller that is killed before its response arrives (an
			// agent shell cuts commands off at 30 s) can still read the outcome with --status.
			await recordTaskLandResult(response);
			if (response.ok && response.outcome === "landed") {
				void deps.broadcastRuntimeWorkspaceStateUpdated(workspaceScope.workspaceId, workspaceScope.workspacePath);
			}
			return response;
		},
		getTaskLandStatus: async (workspaceScope, input): Promise<RuntimeTaskLandStatusResponse> => {
			const body = parseTaskLandStatusRequest(input);
			const [context, taskCard] = await Promise.all([
				loadWorkspaceContext(workspaceScope.workspacePath).catch(() => null),
				readTaskCard(workspaceScope.workspaceId, body.taskId),
			]);
			const status = await probeTaskLandStatus({
				taskId: body.taskId,
				worktreePath: getTaskWorktreePath(workspaceScope.workspacePath, body.taskId),
				baseRef: taskCard.baseRef ?? context?.git.currentBranch ?? "",
				...(body.branch ? { targetBranch: body.branch } : {}),
			});
			return {
				...status,
				taskId: body.taskId,
				// Nothing is wrong with a report about a missing worktree; `ok` means "there was a worktree".
				ok: status.worktreeAvailable,
				baseRef: status.baseRef || null,
				targetBranch: status.targetBranch || null,
				lastResult: status.lastResult
					? { recordedAt: status.lastResult.recordedAt, result: status.lastResult.result }
					: null,
			};
		},
		/**
		 * The autosync ladder for one project: fast-forward, settle Kanban's memory commits, and
		 * rebase a memory-only divergence. A land runs the same ladder for its own project; this is
		 * the caller for a checkout that drifted while nobody landed anything (another machine, a
		 * CLI push), and it decides, reports and never touches the user's own commits.
		 */
		autosyncBaseBranch: async (workspaceScope, input): Promise<RuntimeBaseBranchSyncResponse> => {
			const body = parseBaseBranchSyncRequest(input);
			const [context, config] = await Promise.all([
				loadWorkspaceContext(workspaceScope.workspacePath).catch(() => null),
				loadGlobalRuntimeConfig().catch(() => null),
			]);
			const result = await runBaseBranchAutosync({
				repoPath: workspaceScope.workspacePath,
				baseRef: body.baseRef ?? context?.git.currentBranch ?? "",
				autoRebaseDivergedBranch: config?.autoRebaseDivergedBranch ?? false,
				autoRebaseMemoryOnlyDivergence: config?.autoRebaseMemoryOnlyDivergence ?? true,
			});
			const summary = await getGitSyncSummary(workspaceScope.workspacePath).catch(() => null);
			if (result.outcome !== "diverged" && result.response.ok) {
				void deps.broadcastRuntimeWorkspaceStateUpdated(workspaceScope.workspaceId, workspaceScope.workspacePath);
			}
			return { ...result.response, summary };
		},
		reconcileBaseBranch: async (workspaceScope, input): Promise<RuntimeBaseBranchSyncResponse> => {
			const body = parseBaseBranchReconcileRequest(input);
			const context = await loadWorkspaceContext(workspaceScope.workspacePath).catch(() => null);
			const response = await reconcileBaseBranchDivergence({
				repoPath: workspaceScope.workspacePath,
				baseRef: body.baseRef ?? context?.git.currentBranch ?? "",
				...(body.strategy ? { strategy: body.strategy } : {}),
			});
			const summary = await getGitSyncSummary(workspaceScope.workspacePath).catch(() => null);
			if (response.ok) {
				void deps.broadcastRuntimeWorkspaceStateUpdated(workspaceScope.workspaceId, workspaceScope.workspacePath);
			}
			return {
				...response,
				summary,
			};
		},
		prepareBranchReconcileWorktree: async (
			workspaceScope,
			input,
		): Promise<RuntimeBranchReconcileWorktreePrepareResponse> => {
			const body = parseBaseBranchReconcileRequest(input);
			const context = await loadWorkspaceContext(workspaceScope.workspacePath).catch(() => null);
			return await prepareBranchReconcileWorktree({
				repoPath: workspaceScope.workspacePath,
				baseRef: body.baseRef ?? context?.git.currentBranch ?? "",
			});
		},
		landBranchReconcileWorktree: async (
			workspaceScope,
			input,
		): Promise<RuntimeBranchReconcileWorktreeLandResponse> => {
			const context = await loadWorkspaceContext(workspaceScope.workspacePath).catch(() => null);
			const response = await landBranchReconcileWorktree({
				repoPath: workspaceScope.workspacePath,
				baseRef: input.baseRef?.trim() || context?.git.currentBranch || "",
				worktreePath: input.worktreePath,
			});
			if (response.ok) {
				void deps.broadcastRuntimeWorkspaceStateUpdated(workspaceScope.workspaceId, workspaceScope.workspacePath);
			}
			return response;
		},
		abortBranchReconcileWorktree: async (
			workspaceScope,
			input,
		): Promise<RuntimeBranchReconcileWorktreeAbortResponse> => {
			const context = await loadWorkspaceContext(workspaceScope.workspacePath).catch(() => null);
			return await removeReconcileWorktree({
				repoPath: workspaceScope.workspacePath,
				baseRef: input.baseRef?.trim() || context?.git.currentBranch || "",
				worktreePath: input.worktreePath,
			});
		},
		deleteWorktree: async (workspaceScope, input) => {
			const body = parseWorktreeDeleteRequest(input);
			return await deleteTaskWorktree({
				repoPath: workspaceScope.workspacePath,
				taskId: body.taskId,
			});
		},
		loadTaskContext: async (workspaceScope, input) => {
			const normalizedInput = normalizeRequiredTaskWorkspaceScopeInput(input);
			return await getTaskWorkspaceInfo({
				cwd: workspaceScope.workspacePath,
				taskId: normalizedInput.taskId,
				baseRef: normalizedInput.baseRef,
			});
		},
		searchFiles: async (workspaceScope, input) => {
			const query = input.query.trim();
			const limit = input.limit;
			const files = await searchWorkspaceFiles(workspaceScope.workspacePath, query, limit);
			return {
				query,
				files,
			} satisfies RuntimeWorkspaceFileSearchResponse;
		},
		loadState: async (workspaceScope) => {
			return await deps.buildWorkspaceStateSnapshot(workspaceScope.workspaceId, workspaceScope.workspacePath);
		},
		notifyStateUpdated: async (workspaceScope) => {
			void deps.broadcastRuntimeWorkspaceStateUpdated(workspaceScope.workspaceId, workspaceScope.workspacePath);
			void deps.broadcastRuntimeProjectsUpdated(workspaceScope.workspaceId);
			return {
				ok: true,
			};
		},
		saveState: async (workspaceScope, input) => {
			try {
				const terminalManager = await deps.ensureTerminalManagerForWorkspace(
					workspaceScope.workspaceId,
					workspaceScope.workspacePath,
				);
				// The manager hydrated its entries from this very file at startup; letting them
				// overwrite the payload blindly is what wrote a stale Cline summary (cost, agent
				// time, state) back over a newer one on every save.
				overlayLiveSessionSummaries(input.sessions, terminalManager);
				const response = await saveWorkspaceState(workspaceScope.workspacePath, input);
				void deps.broadcastRuntimeWorkspaceStateUpdated(workspaceScope.workspaceId, workspaceScope.workspacePath);
				void deps.broadcastRuntimeProjectsUpdated(workspaceScope.workspaceId);
				return response;
			} catch (error) {
				if (error instanceof WorkspaceStateConflictError) {
					throw new TRPCError({
						code: "CONFLICT",
						message: error.message,
						cause: {
							currentRevision: error.currentRevision,
						},
					});
				}
				throw error;
			}
		},
		loadWorkspaceChanges: async (workspaceScope) => {
			return await getWorkspaceChanges(workspaceScope.workspacePath);
		},
		loadGitLog: async (workspaceScope, input) => {
			const taskScope = normalizeOptionalTaskWorkspaceScopeInput(input.taskScope ?? null);
			let logCwd = workspaceScope.workspacePath;
			if (taskScope) {
				logCwd = await resolveTaskCwd({
					cwd: workspaceScope.workspacePath,
					taskId: taskScope.taskId,
					baseRef: taskScope.baseRef,
					ensure: false,
				});
			}
			return await getGitLog({
				cwd: logCwd,
				ref: input.ref ?? null,
				refs: input.refs ?? null,
				maxCount: input.maxCount,
				skip: input.skip,
			});
		},
		loadGitRefs: async (workspaceScope, input) => {
			const taskScope = normalizeOptionalTaskWorkspaceScopeInput(input ?? null);
			let refsCwd = workspaceScope.workspacePath;
			if (taskScope) {
				refsCwd = await resolveTaskCwd({
					cwd: workspaceScope.workspacePath,
					taskId: taskScope.taskId,
					baseRef: taskScope.baseRef,
					ensure: false,
				});
			}
			return await getGitRefs(refsCwd);
		},
		loadCommitDiff: async (workspaceScope, input) => {
			const taskScope = normalizeOptionalTaskWorkspaceScopeInput(input.taskScope ?? null);
			let diffCwd = workspaceScope.workspacePath;
			if (taskScope) {
				diffCwd = await resolveTaskCwd({
					cwd: workspaceScope.workspacePath,
					taskId: taskScope.taskId,
					baseRef: taskScope.baseRef,
					ensure: false,
				});
			}
			return await getCommitDiff({
				cwd: diffCwd,
				commitHash: input.commitHash,
			});
		},
		loadLinkedProjects: async (workspaceScope): Promise<RuntimeLinkedProjectsResponse> => {
			const [linkedProjects, handoffSettings] = await Promise.all([
				resolveLinkedProjectLinks(workspaceScope.workspaceId),
				readLinkedProjectHandoffSettings(workspaceScope.workspaceId),
			]);
			return {
				workspaceId: workspaceScope.workspaceId,
				workspacePath: workspaceScope.workspacePath,
				linkedProjects: linkedProjects.map((link) => ({
					label: link.label,
					projectId: link.projectId,
					projectName: link.projectName,
					missing: link.missing,
				})),
				handoffSettings,
			};
		},
		saveLinkedProjects: async (workspaceScope, input): Promise<RuntimeLinkedProjectsResponse> => {
			const registered = await listWorkspaceIndexEntries();
			const links = buildLinkedProjectLinks({
				selfWorkspaceId: workspaceScope.workspaceId,
				registered,
				requested: input.links,
			});
			// Links and the handoff policy are one dialog and one Save: an absent policy keeps
			// whatever is stored, so an older caller cannot silently reset it.
			await writeLinkedProjectLinks(workspaceScope.workspaceId, links, input.handoffSettings);
			const [linkedProjects, handoffSettings] = await Promise.all([
				resolveLinkedProjectLinks(workspaceScope.workspaceId),
				readLinkedProjectHandoffSettings(workspaceScope.workspaceId),
			]);
			return {
				workspaceId: workspaceScope.workspaceId,
				workspacePath: workspaceScope.workspacePath,
				linkedProjects: linkedProjects.map((link) => ({
					label: link.label,
					projectId: link.projectId,
					projectName: link.projectName,
					missing: link.missing,
				})),
				handoffSettings,
			};
		},
		loadLinkedCheckouts: async (workspaceScope, input): Promise<RuntimeLinkedCheckoutsResponse> => {
			const taskId = input.taskId.trim();
			const worktreePath = getTaskWorktreePath(workspaceScope.workspacePath, taskId);
			const linkedCheckouts = await getLinkedCheckoutStatuses({
				repoRoot: workspaceScope.workspacePath,
				taskId,
				worktreePath,
			});
			return { taskId, worktreePath, linkedCheckouts };
		},
		setLinkedCheckoutEnabled: async (workspaceScope, input): Promise<RuntimeLinkedCheckoutsResponse> => {
			const taskId = input.taskId.trim();
			const label = normalizeLinkedCheckoutLabel(input.label);
			if (!label) {
				throw new Error(`Invalid linked checkout label "${input.label}".`);
			}
			await setLinkedCheckoutOptIn({ taskId, label, enabled: input.enabled });
			const worktreePath = getTaskWorktreePath(workspaceScope.workspacePath, taskId);
			if (input.enabled) {
				// Granting is only half the job: the checkout has to exist before an agent can
				// use it, and failure is reported through the returned status.
				const grant = (
					await resolveLinkedCheckoutGrants({
						repoRoot: workspaceScope.workspacePath,
						taskId,
						worktreePath,
					})
				).find((entry) => entry.label === label);
				if (grant) {
					await materializeLinkedCheckout(grant);
				}
			}
			void deps.broadcastRuntimeWorkspaceStateUpdated(workspaceScope.workspaceId, workspaceScope.workspacePath);
			const linkedCheckouts = await getLinkedCheckoutStatuses({
				repoRoot: workspaceScope.workspacePath,
				taskId,
				worktreePath,
			});
			return { taskId, worktreePath, linkedCheckouts };
		},
		publishLinkedCheckouts: async (workspaceScope, input): Promise<RuntimeLinkedCheckoutPublishResponse> => {
			const taskId = input.taskId.trim();
			const worktreePath = getTaskWorktreePath(workspaceScope.workspacePath, taskId);
			const grants = await resolveLinkedCheckoutGrants({
				repoRoot: workspaceScope.workspacePath,
				taskId,
				worktreePath,
			});
			const wantedLabel = input.label ? normalizeLinkedCheckoutLabel(input.label) : null;
			const selected = wantedLabel ? grants.filter((grant) => grant.label === wantedLabel) : grants;
			const results: RuntimeLinkedCheckoutPublishResult[] = [];
			for (const grant of selected) {
				results.push(
					await publishLinkedCheckout(grant, {
						message: `Kanban task ${taskId}: update ${grant.label}`,
					}),
				);
			}
			const ok = results.length > 0 && results.every((result) => result.ok);
			if (results.some((result) => result.pushed)) {
				void deps.broadcastRuntimeWorkspaceStateUpdated(workspaceScope.workspaceId, workspaceScope.workspacePath);
			}
			return { taskId, ok, results };
		},
	};
}
