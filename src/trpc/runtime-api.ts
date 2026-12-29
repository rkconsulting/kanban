// Coordinates the runtime-side TRPC handlers used by the browser.
// This is the main backend entrypoint for sessions, settings, git, and
// workspace actions, but detailed Cline, terminal, and config behavior
// should stay in focused services instead of accumulating here.

import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { TRPCError } from "@trpc/server";
import { buildAutoContinueDiagnostics } from "../auto-continue/auto-continue-diagnostics";
import { handleEvaluateAutoContinue } from "../auto-continue/auto-continue-evaluate-handler";
import {
	type AutoContinueSettings,
	loadAutoContinueSettings,
	resolveAutoContinueApiKey,
	resolveAutoContinueOpenRouterKey,
	resolveAutoContinueTypeSafeKey,
	saveAutoContinueSettings,
} from "../auto-continue/auto-continue-settings";
import { resolveTaskSessionPrompt } from "../auto-continue/task-status-prompt";
import { resolveKanbanCompactionConfig } from "../cline-sdk/cline-compaction-resolver";
import { createClineMcpRuntimeService } from "../cline-sdk/cline-mcp-runtime-service";
import { createClineMcpSettingsService } from "../cline-sdk/cline-mcp-settings-service";
import { createClineProviderService } from "../cline-sdk/cline-provider-service";
import { joinSessionWarningMessages } from "../cline-sdk/cline-session-state";
import { resolveSkillForLaunch } from "../cline-sdk/cline-skills";
import { isClineClearSlashCommand } from "../cline-sdk/cline-slash-commands";
import type { ClineTaskSessionService, TaskProngLaunchRequest } from "../cline-sdk/cline-task-session-service";
import type { RuntimeConfigState } from "../config/runtime-config";
import { updateGlobalRuntimeConfig, updateRuntimeConfig } from "../config/runtime-config";
import type {
	RuntimeAutoContinueSettings,
	RuntimeCommandRunResponse,
	RuntimeRunUpdateResponse,
	RuntimeUpdateStatusResponse,
} from "../core/api-contract";
import {
	parseClineAccountSwitchRequest,
	parseClineAddProviderRequest,
	parseClineDeviceAuthCompleteRequest,
	parseClineMcpOAuthRequest,
	parseClineMcpSettingsSaveRequest,
	parseClineOauthLoginRequest,
	parseClineProviderModelsRequest,
	parseClineProviderSettingsSaveRequest,
	parseClineUpdateProviderRequest,
	parseCommandRunRequest,
	parseRuntimeConfigSaveRequest,
	parseShellSessionStartRequest,
	parseTaskChatAbortRequest,
	parseTaskChatCancelRequest,
	parseTaskChatForkRequest,
	parseTaskChatMessagesRequest,
	parseTaskChatProngSwitchRequest,
	parseTaskChatPruneRequest,
	parseTaskChatReloadRequest,
	parseTaskChatSendRequest,
	parseTaskSessionInputRequest,
	parseTaskSessionLivenessRequest,
	parseTaskSessionStartRequest,
	parseTaskSessionStopRequest,
} from "../core/api-validation";
import { isHomeAgentSessionId } from "../core/home-agent-session";
import { reportRuntimeWarning } from "../core/runtime-logger";
import { resolveTaskTitle } from "../core/task-title.js";
import { openInBrowser } from "../server/browser";
import { hydrateTaskImages } from "../state/card-image-store";
import { loadWorkspaceState } from "../state/workspace-state";
import { buildRuntimeConfigResponse, resolveAgentCommand } from "../terminal/agent-registry";
import type { TerminalSessionManager } from "../terminal/session-manager";
import { loadTurnGuardSettings, saveTurnGuardSettings } from "../turn-guard/turn-guard-settings";
import type { UsageSample } from "../usage/usage-buckets";
import { resolveTaskCwd, resolveTaskSessionWorktree } from "../workspace/task-worktree";
import { captureTaskTurnCheckpoint } from "../workspace/turn-checkpoints";
import type { RuntimeTrpcContext, RuntimeTrpcWorkspaceScope } from "./app-router";

export interface CreateRuntimeApiDependencies {
	getActiveWorkspaceId: () => string | null;
	getActiveRuntimeConfig?: () => RuntimeConfigState;
	loadScopedRuntimeConfig: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeConfigState>;
	setActiveRuntimeConfig: (config: RuntimeConfigState) => void;
	getScopedTerminalManager: (scope: RuntimeTrpcWorkspaceScope) => Promise<TerminalSessionManager>;
	getScopedClineTaskSessionService: (scope: RuntimeTrpcWorkspaceScope) => Promise<ClineTaskSessionService>;
	resolveInteractiveShellCommand: () => { binary: string; args: string[] };
	runCommand: (command: string, cwd: string) => Promise<RuntimeCommandRunResponse>;
	broadcastClineMcpAuthStatusesUpdated?: (
		statuses: Awaited<ReturnType<ReturnType<typeof createClineMcpRuntimeService>["getAuthStatuses"]>>,
	) => void;
	broadcastTaskChatCleared?: (workspaceId: string, taskId: string) => void;
	bumpClineSessionContextVersion?: () => void;
	prepareForStateReset?: () => Promise<void>;
	getUpdateStatus: () => RuntimeUpdateStatusResponse;
	runUpdateNow: () => Promise<RuntimeRunUpdateResponse>;
	/**
	 * Records Kanban's own paid calls (today the auto-continue judge) in the usage ledger. Optional
	 * so a test can construct the api without a ledger.
	 */
	recordUsage?: (sample: UsageSample) => void;
}

function toAutoContinueSettingsResponse(
	settings: AutoContinueSettings,
	sharedOpenRouterApiKeyConfigured: boolean,
): RuntimeAutoContinueSettings {
	const dedicatedOpenRouterKey = resolveAutoContinueOpenRouterKey(settings) !== null;
	return {
		enabled: settings.enabled,
		judgeConfirmationEnabled: settings.judgeConfirmationEnabled,
		provider: settings.provider,
		openRouterApiKeyConfigured: dedicatedOpenRouterKey,
		// Only claim a shared key when it is the one the OpenRouter provider would actually use.
		openRouterApiKeyShared:
			settings.provider === "openrouter" && !dedicatedOpenRouterKey && sharedOpenRouterApiKeyConfigured,
		typeSafeApiKeyConfigured: resolveAutoContinueTypeSafeKey(settings) !== null,
		model: settings.model,
		finishedThreshold: settings.finishedThreshold,
		nudgeBudget: settings.nudgeBudget,
	};
}

/**
 * Resolve the task's base branch from the board.
 *
 * Only the cold session paths need it: a worktree that has to be created (a card restored from
 * Done, a restart after its directory was cleaned up) is built from that branch. Everywhere else
 * the base ref travels with the request.
 */
async function resolveTaskBaseRef(workspacePath: string, taskId: string): Promise<string> {
	const state = await loadWorkspaceState(workspacePath);
	for (const column of state.board.columns) {
		const card = column.cards.find((candidate) => candidate.id === taskId);
		if (card) {
			return card.baseRef;
		}
	}
	throw new Error(`Task "${taskId}" is not on this board, so its base branch could not be resolved.`);
}

/**
 * Books Kanban's own paid call — today the auto-continue judge — in the usage ledger.
 *
 * It is recorded as `kind: "auxiliary"` so the dialog can tell Kanban's spending apart from the
 * agent's, while "spend today" still includes it. A call the provider did not price still counts as a
 * request (and an `unpricedRequests` entry), so a free-looking total is never claimed.
 */
function recordAuxiliaryUsage(
	deps: CreateRuntimeApiDependencies,
	scope: RuntimeTrpcWorkspaceScope,
	costUsd: number | null,
): void {
	if (!deps.recordUsage) {
		return;
	}
	const settings = loadAutoContinueSettings();
	deps.recordUsage({
		at: Date.now(),
		kind: "auxiliary",
		providerId: settings.provider,
		modelId: settings.model,
		workspacePath: scope.workspacePath,
		inputTokens: 0,
		outputTokens: 0,
		cacheReadTokens: 0,
		cacheWriteTokens: 0,
		costDeltaUsd: typeof costUsd === "number" && Number.isFinite(costUsd) ? costUsd : null,
	});
}

export function createRuntimeApi(deps: CreateRuntimeApiDependencies): RuntimeTrpcContext["runtimeApi"] {
	const clineProviderService = createClineProviderService();
	const clineMcpSettingsService = createClineMcpSettingsService();
	const clineMcpRuntimeService = createClineMcpRuntimeService({
		onAuthStatusesChanged: (statuses) => {
			deps.broadcastClineMcpAuthStatusesUpdated?.(statuses);
		},
	});
	const debugResetTargetPaths = [
		join(homedir(), ".cline", "data"),
		join(homedir(), ".cline", "kanban"),
		join(homedir(), ".cline", "worktrees"),
	] as const;

	const buildConfigResponse = (runtimeConfig: RuntimeConfigState) =>
		buildRuntimeConfigResponse(runtimeConfig, clineProviderService.getProviderSettingsSummary());

	/**
	 * Everything opening a conversation prong needs that is not the conversation itself.
	 *
	 * A prong is opened in the task's own worktree, on the model the install is configured for, with
	 * the compaction budget resolved for that model — the same three things a cold start resolves. The
	 * conversation (which messages, which prompt) is the caller's, so a fork, a prong switch and a
	 * prune all share this and cannot drift apart.
	 */
	const resolveProngLaunch = async (
		workspaceScope: RuntimeTrpcWorkspaceScope,
		taskId: string,
	): Promise<TaskProngLaunchRequest> => {
		let cwd = workspaceScope.workspacePath;
		let baseRef = "";
		if (!isHomeAgentSessionId(taskId)) {
			baseRef = await resolveTaskBaseRef(workspaceScope.workspacePath, taskId);
			const worktree = await resolveTaskSessionWorktree({
				cwd: workspaceScope.workspacePath,
				taskId,
				baseRef,
			});
			cwd = worktree.path;
		}
		const clineLaunchConfig = await clineProviderService.resolveLaunchConfig();
		const scopedRuntimeConfig = await deps.loadScopedRuntimeConfig(workspaceScope);
		const { compaction, contextWindowTokens, contextBudgetTokens } = await resolveKanbanCompactionConfig({
			runtimeConfig: scopedRuntimeConfig,
			providerId: clineLaunchConfig.providerId,
			modelId: clineLaunchConfig.modelId,
		});
		const terminalManager = await deps.getScopedTerminalManager(workspaceScope);
		return {
			cwd,
			workspacePath: workspaceScope.workspacePath,
			...(baseRef ? { baseRef } : {}),
			providerId: clineLaunchConfig.providerId,
			modelId: clineLaunchConfig.modelId,
			apiKey: clineLaunchConfig.apiKey,
			baseUrl: clineLaunchConfig.baseUrl,
			reasoningEffort: clineLaunchConfig.reasoningEffort,
			compaction,
			contextWindowTokens,
			contextBudgetTokens,
			// The live entry is the primary source inside the service; this covers a card that is
			// being opened for the first time in this process.
			previousTaskSummary: terminalManager.getSummary(taskId) ?? null,
		};
	};

	return {
		loadConfig: async (workspaceScope) => {
			const activeRuntimeConfig = deps.getActiveRuntimeConfig?.();
			if (!workspaceScope && !activeRuntimeConfig) {
				throw new Error("No active runtime config provider is available.");
			}
			let scopedRuntimeConfig: RuntimeConfigState;
			if (workspaceScope) {
				scopedRuntimeConfig = await deps.loadScopedRuntimeConfig(workspaceScope);
			} else if (activeRuntimeConfig) {
				scopedRuntimeConfig = activeRuntimeConfig;
			} else {
				throw new Error("No active runtime config provider is available.");
			}
			return buildConfigResponse(scopedRuntimeConfig);
		},
		saveConfig: async (workspaceScope, input) => {
			const parsed = parseRuntimeConfigSaveRequest(input);
			let nextRuntimeConfig: RuntimeConfigState;
			if (workspaceScope) {
				nextRuntimeConfig = await updateRuntimeConfig(workspaceScope.workspacePath, parsed);
			} else {
				const activeRuntimeConfig = deps.getActiveRuntimeConfig?.();
				if (!activeRuntimeConfig) {
					throw new TRPCError({
						code: "BAD_REQUEST",
						message: "No active runtime config is available.",
					});
				}
				nextRuntimeConfig = await updateGlobalRuntimeConfig(activeRuntimeConfig, parsed);
			}
			if (workspaceScope && workspaceScope.workspaceId === deps.getActiveWorkspaceId()) {
				deps.setActiveRuntimeConfig(nextRuntimeConfig);
			}
			if (!workspaceScope) {
				deps.setActiveRuntimeConfig(nextRuntimeConfig);
			}
			return buildConfigResponse(nextRuntimeConfig);
		},
		getAutoContinueSettings: async () => {
			return toAutoContinueSettingsResponse(
				loadAutoContinueSettings(),
				clineProviderService.getSharedOpenRouterApiKey() !== null,
			);
		},
		saveAutoContinueSettings: async (_workspaceScope, input) => {
			const saved = await saveAutoContinueSettings(input);
			return toAutoContinueSettingsResponse(saved, clineProviderService.getSharedOpenRouterApiKey() !== null);
		},
		// Machine-wide, like the auto-continue settings: the guard is how this install treats a
		// running agent, not a property of one project.
		getTurnGuardSettings: async () => loadTurnGuardSettings(),
		saveTurnGuardSettings: async (_workspaceScope, input) => saveTurnGuardSettings(input),
		// A confirmation is the runtime's decision to allow the next step; it never dispatches a turn
		// itself, so the UI's follow-up Continue is what actually resumes the agent.
		confirmTaskGuard: async (workspaceScope, input) => {
			const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
			return clineTaskSessionService.confirmTaskGuard(input.taskId);
		},
		getAutoContinueDiagnostics: async (workspaceScope) => {
			if (!workspaceScope) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "Auto-continue diagnostics require a workspace scope.",
				});
			}
			const settings = loadAutoContinueSettings();
			const sharedOpenRouterApiKey = clineProviderService.getSharedOpenRouterApiKey();
			const [clineTaskSessionService, terminalManager] = await Promise.all([
				deps.getScopedClineTaskSessionService(workspaceScope),
				deps.getScopedTerminalManager(workspaceScope),
			]);
			return buildAutoContinueDiagnostics({
				summaries: [...clineTaskSessionService.listSummaries(), ...terminalManager.listSummaries()],
				settings,
				judgeConfigured: resolveAutoContinueApiKey(settings, { sharedOpenRouterApiKey }) !== null,
			});
		},
		// The decision is recorded at evaluation time, so the client tells us whether the nudge
		// actually reached the session. A late ack for an older decision is ignored.
		acknowledgeAutoContinueNudge: async (workspaceScope, input) => {
			if (!workspaceScope) {
				return false;
			}
			const owners = [
				await deps.getScopedClineTaskSessionService(workspaceScope),
				await deps.getScopedTerminalManager(workspaceScope),
			];
			for (const owner of owners) {
				const summary = owner.markAutoContinueDelivery(input.taskId, {
					delivered: input.delivered,
					decisionAt: input.decisionAt ?? null,
					error: input.error ?? null,
				});
				if (summary) {
					return true;
				}
			}
			return false;
		},
		// One task, not the feature. The flag lives on the session summary, so it survives a reload,
		// a restart and a second browser — and `evaluateAutoContinue` reads it back as a stop gate.
		setQueuedTurn: async (workspaceScope, input) => {
			if (!workspaceScope) {
				return false;
			}
			const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
			// A queued turn only exists for a native Cline session: a PTY agent has no chat
			// transcript to delay a turn in, so it reports "no session" and the composer says so.
			return Boolean(clineTaskSessionService.setTaskQueuedTurn(input.taskId, input.queuedTurn));
		},
		setTaskAutoContinueDisabled: async (workspaceScope, input) => {
			if (!workspaceScope) {
				return false;
			}
			const owners = [
				await deps.getScopedClineTaskSessionService(workspaceScope),
				await deps.getScopedTerminalManager(workspaceScope),
			];
			for (const owner of owners) {
				if (owner.setAutoContinueDisabled(input.taskId, input.disabled)) {
					return true;
				}
			}
			return false;
		},
		evaluateAutoContinue: async (workspaceScope, input) => {
			if (!workspaceScope) {
				return {
					ok: false,
					action: null,
					reason: null,
					source: null,
					prompt: null,
					attempt: null,
					costUsd: null,
					error: "Auto-continue evaluation requires a workspace scope.",
					judgeScore: null,
					decisionAt: null,
				};
			}
			// Reuse the main provider's key when it is OpenRouter, so a single connection can power
			// both the agent and the auto-continue judge. The key never leaves the runtime.
			const response = await handleEvaluateAutoContinue({
				request: input,
				owners: [
					await deps.getScopedClineTaskSessionService(workspaceScope),
					await deps.getScopedTerminalManager(workspaceScope),
				],
				sharedOpenRouterApiKey: clineProviderService.getSharedOpenRouterApiKey(),
			});
			// The judge is a paid call of Kanban's own, so "what did I spend today" has to include it.
			// Only a judge decision made a call; a tier-0 heuristic decision is free.
			if (response.source === "judge") {
				recordAuxiliaryUsage(deps, workspaceScope, response.costUsd);
			}
			return response;
		},
		saveClineProviderSettings: async (_workspaceScope, input) => {
			const body = parseClineProviderSettingsSaveRequest(input);
			const response = clineProviderService.saveProviderSettings(body);
			deps.bumpClineSessionContextVersion?.();
			return response;
		},
		addClineProvider: async (_workspaceScope, input) => {
			const body = parseClineAddProviderRequest(input);
			const response = await clineProviderService.addCustomProvider(body);
			deps.bumpClineSessionContextVersion?.();
			return response;
		},
		updateClineProvider: async (_workspaceScope, input) => {
			const body = parseClineUpdateProviderRequest(input);
			const response = await clineProviderService.updateCustomProvider(body);
			deps.bumpClineSessionContextVersion?.();
			return response;
		},
		startTaskSession: async (workspaceScope, input) => {
			try {
				const body = parseTaskSessionStartRequest(input);
				// Both launch kinds reopen an existing session instead of starting a fresh turn:
				// `resumeFromTrash` restores a card from Done (and its transcript has to be
				// cleared), while `resume` reopens a session in place after its process died with
				// the runtime. Only the trash path discards the cached chat.
				const isResume = body.resumeFromTrash === true || body.resume === true;
				if (body.resumeFromTrash) {
					deps.broadcastTaskChatCleared?.(workspaceScope.workspaceId, body.taskId);
				}
				// A card stores its images as keys in the content-addressed store; the agent needs
				// the bytes, and this launch is the only place they are needed. Resolving here (and
				// not in the browser) is what lets `board.json` stay free of base64.
				const sessionImages = await hydrateTaskImages(body.images);
				const requestedClineTaskMode = body.mode ?? "act";
				const scopedRuntimeConfig = await deps.loadScopedRuntimeConfig(workspaceScope);
				// A task session is only ever started in a worktree that is a usable git worktree, so
				// the agent cannot end up reading a directory that is missing or half built.
				const taskWorktree = isHomeAgentSessionId(body.taskId)
					? null
					: await resolveTaskSessionWorktree({
							cwd: workspaceScope.workspacePath,
							taskId: body.taskId,
							baseRef: body.baseRef,
						});
				const taskCwd = taskWorktree?.path ?? workspaceScope.workspacePath;
				// The skill a task picked is inlined here, at the one seam both the Cline session
				// and the PTY adapters take their prompt from, so applying it never depends on the
				// agent deciding to load something. A skill that has since been deleted is not
				// applied: the card and the detail view still name it, and the log says why.
				const requestedSkillId = body.skillId?.trim();
				const taskSkill = requestedSkillId
					? await resolveSkillForLaunch({
							repoPath: workspaceScope.workspacePath,
							worktreePath: taskCwd,
							skillId: requestedSkillId,
						}).catch(() => null)
					: null;
				if (requestedSkillId && !taskSkill) {
					reportRuntimeWarning(
						`Task ${body.taskId} asked for skill "${requestedSkillId}", which no longer exists; starting without it.`,
					);
				}
				// Every task prompt opens with the task status protocol block so auto-continue can
				// tell "finished" apart from "out of turn"; the selected skill follows it, and the
				// user's own request stays last.
				const taskPrompt = resolveTaskSessionPrompt({
					taskId: body.taskId,
					prompt: body.prompt,
					skill: taskSkill
						? {
								name: taskSkill.name,
								description: taskSkill.description,
								instructions: taskSkill.instructions,
							}
						: null,
				});
				// A resume reopens a conversation instead of producing a turn, so there is nothing
				// new to checkpoint.
				const shouldCaptureTurnCheckpoint = !isResume && !isHomeAgentSessionId(body.taskId);

				// Per-task config source-of-truth precedence:
				//
				// agentId resolution (which agent runtime to use):
				//   1. previousTerminalAgentId — persisted in the terminal session summary from
				//      the last run; ensures trash-restore resumes with the same agent runtime.
				//   2. body.agentId — the card's current per-task agent override.
				//   3. scopedRuntimeConfig.selectedAgentId — the workspace-level default.
				//
				// clineSettings (which LLM model and reasoning profile the Cline agent uses):
				//   Always taken from the card's current override object. There is no
				//   session-level persistence for these;
				//   if the user changes the model on the card, the next session launch
				//   (including trash-restore) uses the updated values.
				const terminalManager = await deps.getScopedTerminalManager(workspaceScope);
				// The terminal manager also holds the summaries hydrated from `sessions.json` at
				// startup, so this is the last known Kanban summary for the task. The Cline service
				// uses it to keep a task's already-incurred spend when it has to rebuild the summary
				// (a cold start after a runtime restart).
				const previousTaskSummary = terminalManager.getSummary(body.taskId);
				// A resume must reopen the session with the agent runtime it was running on, so the
				// persisted summary wins over the card's current override.
				const previousTerminalAgentId = isResume ? (previousTaskSummary?.agentId ?? null) : null;
				const effectiveAgentId = previousTerminalAgentId ?? body.agentId ?? scopedRuntimeConfig.selectedAgentId;
				let useClinePath = effectiveAgentId === "cline";
				const shouldProbePersistedClineSession = isResume && !useClinePath && previousTerminalAgentId === null;
				if (shouldProbePersistedClineSession) {
					// If the terminal summary already has a concrete non-Cline agentId,
					// skip Cline persisted-session probing. That probe can cold-start the
					// Cline session host and adds multi-second latency to Codex restores.
					const clineSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
					const persistedSession = await clineSessionService
						.rebindPersistedTaskSession(body.taskId)
						.catch(() => null);
					if (persistedSession) {
						useClinePath = true;
					}
				}

				if (useClinePath) {
					const hasTaskLevelClineSettingsOverride = body.clineSettings !== undefined;
					const clineLaunchConfig = await clineProviderService.resolveLaunchConfig({
						providerIdOverride: body.clineSettings?.providerId ?? undefined,
						modelIdOverride: body.clineSettings?.modelId ?? undefined,
						...(hasTaskLevelClineSettingsOverride
							? {
									reasoningEffortOverride: body.clineSettings?.reasoningEffort ?? null,
								}
							: {}),
					});
					const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
					const resolvedClineTitle = resolveTaskTitle(body.taskTitle?.trim(), body.prompt);
					const { compaction, contextWindowTokens, contextBudgetTokens } = await resolveKanbanCompactionConfig({
						runtimeConfig: scopedRuntimeConfig,
						providerId: clineLaunchConfig.providerId,
						modelId: clineLaunchConfig.modelId,
					});
					const summary = await clineTaskSessionService.startTaskSession({
						taskId: body.taskId,
						cwd: taskCwd,
						workspacePath: workspaceScope.workspacePath,
						baseRef: body.baseRef,
						prompt: taskPrompt,
						taskTitle: resolvedClineTitle.length > 0 ? resolvedClineTitle : undefined,
						images: sessionImages,
						resumeFromTrash: body.resumeFromTrash,
						// Restoring from Done already rehydrates persisted history; an in-place
						// resume needs it too, and with an empty prompt it lands idle (no turn).
						resumeFromPersistence: isResume,
						providerId: clineLaunchConfig.providerId,
						modelId: clineLaunchConfig.modelId,
						mode: requestedClineTaskMode,
						startInPlanMode: body.startInPlanMode,
						apiKey: clineLaunchConfig.apiKey,
						baseUrl: clineLaunchConfig.baseUrl,
						reasoningEffort: clineLaunchConfig.reasoningEffort,
						compaction,
						contextWindowTokens,
						contextBudgetTokens,
						previousTaskSummary,
					});

					let nextSummary = summary;
					if (shouldCaptureTurnCheckpoint) {
						try {
							const nextTurn = (summary.latestTurnCheckpoint?.turn ?? 0) + 1;
							const checkpoint = await captureTaskTurnCheckpoint({
								cwd: taskCwd,
								taskId: body.taskId,
								turn: nextTurn,
							});
							nextSummary = clineTaskSessionService.applyTurnCheckpoint(body.taskId, checkpoint) ?? summary;
						} catch {
							// Best effort checkpointing only.
						}
					}
					// A rebuilt/restored worktree is worth saying out loud, and the note has to land
					// after the checkpoint patch: the agent may have lost a tool call to the rebuild.
					if (taskWorktree?.warning) {
						// A repaired conversation and a rebuilt worktree are independent facts; neither may
						// hide the other on the summary.
						nextSummary =
							clineTaskSessionService.noteTaskSessionWarning(
								body.taskId,
								joinSessionWarningMessages(nextSummary.warningMessage, taskWorktree.warning) ??
									taskWorktree.warning,
							) ?? nextSummary;
					}

					return {
						ok: true,
						summary: nextSummary,
					};
				}

				const resolvedConfig =
					effectiveAgentId !== scopedRuntimeConfig.selectedAgentId
						? { ...scopedRuntimeConfig, selectedAgentId: effectiveAgentId }
						: scopedRuntimeConfig;
				const resolved = resolveAgentCommand(resolvedConfig);
				if (!resolved) {
					return {
						ok: false,
						summary: null,
						error: "No runnable agent command is configured. Open Settings, install a supported CLI, and select it.",
					};
				}
				const summary = await terminalManager.startTaskSession({
					taskId: body.taskId,
					agentId: resolved.agentId,
					binary: resolved.binary,
					args: resolved.args,
					autonomousModeEnabled: scopedRuntimeConfig.agentAutonomousModeEnabled,
					cwd: taskCwd,
					prompt: taskPrompt,
					images: sessionImages,
					startInPlanMode: body.startInPlanMode,
					resumeSession: isResume,
					cols: body.cols,
					rows: body.rows,
					workspaceId: workspaceScope.workspaceId,
					workspacePath: workspaceScope.workspacePath,
				});

				let nextSummary = summary;
				if (shouldCaptureTurnCheckpoint) {
					try {
						const nextTurn = (summary.latestTurnCheckpoint?.turn ?? 0) + 1;
						const checkpoint = await captureTaskTurnCheckpoint({
							cwd: taskCwd,
							taskId: body.taskId,
							turn: nextTurn,
						});
						nextSummary = terminalManager.applyTurnCheckpoint(body.taskId, checkpoint) ?? summary;
					} catch {
						// Best effort checkpointing only.
					}
				}
				return {
					ok: true,
					summary: nextSummary,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					ok: false,
					summary: null,
					error: message,
				};
			}
		},
		stopTaskSession: async (workspaceScope, input) => {
			try {
				const body = parseTaskSessionStopRequest(input);
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				const clineSummary = await clineTaskSessionService.stopTaskSession(body.taskId);
				if (clineSummary) {
					return {
						ok: true,
						summary: clineSummary,
					};
				}
				const terminalManager = await deps.getScopedTerminalManager(workspaceScope);
				const summary = terminalManager.stopTaskSession(body.taskId);
				return {
					ok: Boolean(summary),
					summary,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					ok: false,
					summary: null,
					error: message,
				};
			}
		},
		// Deliberately strict: an unanswerable probe throws, and a caller that revives a task on
		// "not live" must treat that as "do not launch" rather than as permission to start one.
		getTaskSessionLiveness: async (workspaceScope, input) => {
			const body = parseTaskSessionLivenessRequest(input);
			const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
			if (clineTaskSessionService.isTaskSessionLive(body.taskId)) {
				return { taskId: body.taskId, live: true };
			}
			const terminalManager = await deps.getScopedTerminalManager(workspaceScope);
			return { taskId: body.taskId, live: terminalManager.isTaskSessionLive(body.taskId) };
		},
		sendTaskSessionInput: async (workspaceScope, input) => {
			try {
				const body = parseTaskSessionInputRequest(input);
				const payloadText = body.appendNewline ? `${body.text}\n` : body.text;
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				const clineSummary = body.origin
					? await clineTaskSessionService.sendTaskSessionInput(
							body.taskId,
							payloadText,
							undefined,
							undefined,
							body.origin,
						)
					: await clineTaskSessionService.sendTaskSessionInput(body.taskId, payloadText);
				if (clineSummary) {
					return {
						ok: true,
						summary: clineSummary,
					};
				}
				const terminalManager = await deps.getScopedTerminalManager(workspaceScope);
				const summary = terminalManager.writeInput(body.taskId, Buffer.from(payloadText, "utf8"));
				if (!summary) {
					return {
						ok: false,
						summary: null,
						error: "Task session is not running.",
					};
				}
				return {
					ok: true,
					summary,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					ok: false,
					summary: null,
					error: message,
				};
			}
		},
		getTaskChatMessages: async (workspaceScope, input) => {
			try {
				const body = parseTaskChatMessagesRequest(input);
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				const summary = clineTaskSessionService.getSummary(body.taskId);
				// A summary a restart hydrated from `sessions.json` can sit behind the spend the SDK
				// recorded for the task's persisted session: the browser is what writes that file, so
				// a turn that ended while the browser was closed is missing from it. Opening the card
				// reads that session anyway, so the hydrated copy is repaired from it here.
				const terminalManager = await deps.getScopedTerminalManager(workspaceScope);
				const messages = await clineTaskSessionService.loadTaskSessionMessages(body.taskId, (persistedSpendUsd) => {
					terminalManager.reconcileTaskSpendFromPersistedTotal(body.taskId, persistedSpendUsd);
				});
				if (!summary && messages.length === 0) {
					return {
						ok: false,
						messages: [],
						error: "Task chat session is not available.",
					};
				}
				return {
					ok: true,
					messages,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					ok: false,
					messages: [],
					error: message,
				};
			}
		},
		getClineSlashCommands: async (workspaceScope) => {
			if (!workspaceScope) {
				return {
					commands: [],
				};
			}
			const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
			return {
				commands: await clineTaskSessionService.listSlashCommands(workspaceScope.workspacePath),
			};
		},
		reloadTaskChatSession: async (workspaceScope, input) => {
			try {
				const body = parseTaskChatReloadRequest(input);
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				let summary = await clineTaskSessionService.reloadTaskSession(body.taskId);
				if (!summary && isHomeAgentSessionId(body.taskId)) {
					const clineLaunchConfig = await clineProviderService.resolveLaunchConfig();
					const scopedRuntimeConfig = await deps.loadScopedRuntimeConfig(workspaceScope);
					const { compaction, contextWindowTokens, contextBudgetTokens } = await resolveKanbanCompactionConfig({
						runtimeConfig: scopedRuntimeConfig,
						providerId: clineLaunchConfig.providerId,
						modelId: clineLaunchConfig.modelId,
					});
					summary = await clineTaskSessionService.startTaskSession({
						taskId: body.taskId,
						cwd: workspaceScope.workspacePath,
						workspacePath: workspaceScope.workspacePath,
						prompt: "",
						resumeFromPersistence: true,
						providerId: clineLaunchConfig.providerId,
						modelId: clineLaunchConfig.modelId,
						apiKey: clineLaunchConfig.apiKey,
						baseUrl: clineLaunchConfig.baseUrl,
						reasoningEffort: clineLaunchConfig.reasoningEffort,
						compaction,
						contextWindowTokens,
						contextBudgetTokens,
					});
				}
				if (!summary) {
					return {
						ok: false,
						summary: null,
						error: "Task chat session is not available.",
					};
				}
				return {
					ok: true,
					summary,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					ok: false,
					summary: null,
					error: message,
				};
			}
		},
		// The user's own compaction. Automatic compaction can still be wrong (a provider whose
		// limit is lower than the catalog says), so the meter offers a manual one once it is warm.
		compactTaskSession: async (workspaceScope, input) => {
			const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
			return await clineTaskSessionService.compactTaskSession(input.taskId);
		},
		abortTaskChatTurn: async (workspaceScope, input) => {
			try {
				const body = parseTaskChatAbortRequest(input);
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				const summary = await clineTaskSessionService.abortTaskSession(body.taskId);
				if (!summary) {
					return {
						ok: false,
						summary: null,
						error: "Task chat session is not running.",
					};
				}
				return {
					ok: true,
					summary,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					ok: false,
					summary: null,
					error: message,
				};
			}
		},
		cancelTaskChatTurn: async (workspaceScope, input) => {
			try {
				const body = parseTaskChatCancelRequest(input);
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				const summary = await clineTaskSessionService.cancelTaskTurn(body.taskId);
				if (!summary) {
					return {
						ok: false,
						summary: null,
						error: "Task chat session turn is not running.",
					};
				}
				return {
					ok: true,
					summary,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					ok: false,
					summary: null,
					error: message,
				};
			}
		},
		getClineProviderCatalog: async (_workspaceScope) => {
			return await clineProviderService.getProviderCatalog();
		},
		getClineAccountProfile: async (_workspaceScope) => {
			return await clineProviderService.getClineAccountProfile();
		},
		getClineKanbanAccess: async (_workspaceScope) => {
			return await clineProviderService.getClineKanbanAccess();
		},
		getFeaturebaseToken: async (_workspaceScope) => {
			return await clineProviderService.getFeaturebaseToken();
		},
		getClineAccountBalance: async (_workspaceScope) => {
			return await clineProviderService.getClineAccountBalance();
		},
		getClineAccountOrganizations: async (_workspaceScope) => {
			return await clineProviderService.getClineAccountOrganizations();
		},
		switchClineAccount: async (_workspaceScope, input) => {
			const body = parseClineAccountSwitchRequest(input);
			return await clineProviderService.switchClineAccount(body.organizationId);
		},
		getClineProviderModels: async (_workspaceScope, input) => {
			const body = parseClineProviderModelsRequest(input);
			return await clineProviderService.getProviderModels(body.providerId);
		},
		getClineMcpAuthStatuses: async (_workspaceScope) => {
			const statuses = await clineMcpRuntimeService.getAuthStatuses();
			return {
				statuses,
			};
		},
		runClineMcpServerOAuth: async (_workspaceScope, input) => {
			const body = parseClineMcpOAuthRequest(input);
			const response = await clineMcpRuntimeService.authorizeServer({
				serverName: body.serverName,
				onAuthorizationUrl: (url: string) => {
					openInBrowser(url);
				},
			});
			deps.bumpClineSessionContextVersion?.();
			return response;
		},
		getClineMcpSettings: async (_workspaceScope) => {
			return clineMcpSettingsService.loadSettings();
		},
		saveClineMcpSettings: async (_workspaceScope, input) => {
			const body = parseClineMcpSettingsSaveRequest(input);
			const response = await clineMcpSettingsService.saveSettings(body);
			deps.bumpClineSessionContextVersion?.();
			return response;
		},
		runClineProviderOAuthLogin: async (_workspaceScope, input) => {
			const body = parseClineOauthLoginRequest(input);
			const response = await clineProviderService.runOauthLogin({
				providerId: body.provider,
				baseUrl: body.baseUrl,
			});
			if (response.ok) {
				deps.bumpClineSessionContextVersion?.();
			}
			return response;
		},
		startClineDeviceAuth: async () => {
			return await clineProviderService.startDeviceAuth();
		},
		completeClineDeviceAuth: async (_workspaceScope, input) => {
			const body = parseClineDeviceAuthCompleteRequest(input);
			const response = await clineProviderService.completeDeviceAuth({
				deviceCode: body.deviceCode,
				expiresInSeconds: body.expiresInSeconds,
				pollIntervalSeconds: body.pollIntervalSeconds,
				baseUrl: body.baseUrl,
			});
			if (response.ok) {
				deps.bumpClineSessionContextVersion?.();
			}
			return response;
		},
		sendTaskChatMessage: async (workspaceScope, input) => {
			try {
				const body = parseTaskChatSendRequest(input);
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				if (isClineClearSlashCommand(body.text)) {
					const summary = await clineTaskSessionService.clearTaskSession(body.taskId);
					deps.broadcastTaskChatCleared?.(workspaceScope.workspaceId, body.taskId);
					return {
						ok: true,
						summary,
						message: null,
					};
				}
				const requestedMode = body.mode;
				let summary = await clineTaskSessionService.sendTaskSessionInput(
					body.taskId,
					body.text,
					requestedMode,
					body.images,
				);
				if (!summary) {
					// No live session could take the input (a runtime restart, a card restored from
					// Done, a worktree cleaned up). Reopen the task's persisted session and run this
					// text as its next turn, exactly as an in-place resume does. Prepare the worktree
					// first for a task: a restart into a deleted or half-built directory makes every
					// tool call fail until something else re-creates it, which reads to the agent like
					// a transient sandbox error.
					let cwd = workspaceScope.workspacePath;
					let baseRef = "";
					let worktreeWarning: string | null = null;
					if (!isHomeAgentSessionId(body.taskId)) {
						baseRef = await resolveTaskBaseRef(workspaceScope.workspacePath, body.taskId);
						const worktree = await resolveTaskSessionWorktree({
							cwd: workspaceScope.workspacePath,
							taskId: body.taskId,
							baseRef,
						});
						cwd = worktree.path;
						worktreeWarning = worktree.warning ?? null;
					}
					const clineLaunchConfig = await clineProviderService.resolveLaunchConfig();
					const scopedRuntimeConfig = await deps.loadScopedRuntimeConfig(workspaceScope);
					const { compaction, contextWindowTokens, contextBudgetTokens } = await resolveKanbanCompactionConfig({
						runtimeConfig: scopedRuntimeConfig,
						providerId: clineLaunchConfig.providerId,
						modelId: clineLaunchConfig.modelId,
					});
					summary = await clineTaskSessionService.startTaskSession({
						taskId: body.taskId,
						cwd,
						workspacePath: workspaceScope.workspacePath,
						...(baseRef ? { baseRef } : {}),
						prompt: body.text,
						images: body.images,
						resumeFromPersistence: true,
						providerId: clineLaunchConfig.providerId,
						modelId: clineLaunchConfig.modelId,
						mode: requestedMode,
						apiKey: clineLaunchConfig.apiKey,
						baseUrl: clineLaunchConfig.baseUrl,
						reasoningEffort: clineLaunchConfig.reasoningEffort,
						compaction,
						contextWindowTokens,
						contextBudgetTokens,
					});
					// Noted after the start: dispatching a turn clears the previous warning.
					if (summary && worktreeWarning) {
						summary =
							clineTaskSessionService.noteTaskSessionWarning(
								body.taskId,
								joinSessionWarningMessages(summary.warningMessage, worktreeWarning) ?? worktreeWarning,
							) ?? summary;
					}
				}
				const latestMessage = clineTaskSessionService.listMessages(body.taskId).at(-1) ?? null;
				return {
					ok: true,
					summary,
					message: latestMessage,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					ok: false,
					summary: null,
					error: message,
				};
			}
		},
		forkTaskChatSession: async (workspaceScope, input) => {
			const body = parseTaskChatForkRequest(input);
			try {
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				const launch = await resolveProngLaunch(workspaceScope, body.taskId);
				// A fork opens a new session, so its first turn carries the task status protocol the
				// way a launch turn does. Empty text stays empty: that forks the branch point and
				// leaves the composer to take it from there.
				const response = await clineTaskSessionService.forkTaskSession({
					taskId: body.taskId,
					messageId: body.messageId,
					text: resolveTaskSessionPrompt({ taskId: body.taskId, prompt: body.text }),
					launch,
				});
				if (!response.ok || !response.summary) {
					return response;
				}
				// The fork dispatches a turn, so the pre-turn checkpoint is captured exactly as a
				// launch turn's is — otherwise the Changes view's "last turn" mode has no anchor.
				let summary = response.summary;
				try {
					const checkpoint = await captureTaskTurnCheckpoint({
						cwd: launch.cwd,
						taskId: body.taskId,
						turn: (summary.latestTurnCheckpoint?.turn ?? 0) + 1,
					});
					summary = clineTaskSessionService.applyTurnCheckpoint(body.taskId, checkpoint) ?? summary;
				} catch {
					// Best effort, like every other checkpoint.
				}
				deps.broadcastTaskChatCleared?.(workspaceScope.workspaceId, body.taskId);
				return { ...response, summary };
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return { ok: false, summary: null, outcome: "failed" as const, error: message };
			}
		},
		switchTaskChatProng: async (workspaceScope, input) => {
			const body = parseTaskChatProngSwitchRequest(input);
			try {
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				const launch = await resolveProngLaunch(workspaceScope, body.taskId);
				const response = await clineTaskSessionService.switchTaskProng({
					taskId: body.taskId,
					prongId: body.prongId,
					launch,
				});
				if (response.ok) {
					deps.broadcastTaskChatCleared?.(workspaceScope.workspaceId, body.taskId);
				}
				return response;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return { ok: false, summary: null, outcome: "failed" as const, error: message };
			}
		},
		pruneTaskChatSession: async (workspaceScope, input) => {
			const body = parseTaskChatPruneRequest(input);
			try {
				const clineTaskSessionService = await deps.getScopedClineTaskSessionService(workspaceScope);
				const launch = await resolveProngLaunch(workspaceScope, body.taskId);
				const response = await clineTaskSessionService.pruneTaskSession({
					taskId: body.taskId,
					messageId: body.messageId,
					launch,
				});
				if (response.ok) {
					deps.broadcastTaskChatCleared?.(workspaceScope.workspaceId, body.taskId);
				}
				return response;
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return { ok: false, summary: null, outcome: "failed" as const, error: message };
			}
		},
		startShellSession: async (workspaceScope, input) => {
			try {
				const body = parseShellSessionStartRequest(input);
				const terminalManager = await deps.getScopedTerminalManager(workspaceScope);
				const shell = deps.resolveInteractiveShellCommand();
				const shellCwd = body.workspaceTaskId
					? await resolveTaskCwd({
							cwd: workspaceScope.workspacePath,
							taskId: body.workspaceTaskId,
							baseRef: body.baseRef,
							ensure: true,
						})
					: workspaceScope.workspacePath;
				const summary = await terminalManager.startShellSession({
					taskId: body.taskId,
					cwd: shellCwd,
					cols: body.cols,
					rows: body.rows,
					binary: shell.binary,
					args: shell.args,
				});
				return {
					ok: true,
					summary,
					shellBinary: shell.binary,
				};
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				return {
					ok: false,
					summary: null,
					shellBinary: null,
					error: message,
				};
			}
		},
		runCommand: async (workspaceScope, input) => {
			try {
				const body = parseCommandRunRequest(input);
				return await deps.runCommand(body.command, workspaceScope.workspacePath);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				throw new TRPCError({
					code: "INTERNAL_SERVER_ERROR",
					message,
				});
			}
		},
		resetAllState: async (_workspaceScope) => {
			await deps.prepareForStateReset?.();
			await Promise.all(
				debugResetTargetPaths.map(async (path) => {
					await rm(path, { recursive: true, force: true });
				}),
			);
			return {
				ok: true,
				clearedPaths: [...debugResetTargetPaths],
			};
		},
		openFile: async (input) => {
			const filePath = input.filePath.trim();
			if (!filePath) {
				throw new TRPCError({
					code: "BAD_REQUEST",
					message: "File path cannot be empty.",
				});
			}
			openInBrowser(filePath);
			return { ok: true };
		},
		getUpdateStatus: async () => {
			return deps.getUpdateStatus();
		},
		runUpdateNow: async () => {
			return await deps.runUpdateNow();
		},
	};
}
