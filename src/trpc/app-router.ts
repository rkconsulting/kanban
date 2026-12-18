// Defines the typed TRPC boundary between the browser and the local runtime.
// Keep request and response contracts plus workspace-scoped procedures here,
// and delegate domain behavior to runtime-api.ts and lower-level services.
import type { inferRouterInputs, inferRouterOutputs } from "@trpc/server";
import { initTRPC, TRPCError } from "@trpc/server";
import { z } from "zod";

import type {
	RuntimeArchiveCompactResponse,
	RuntimeArchivePolicy,
	RuntimeArchivePolicySaveRequest,
	RuntimeArchivePruneResponse,
	RuntimeArchiveWorkspaceStats,
	RuntimeAutoContinueDiagnostics,
	RuntimeAutoContinueEvaluateRequest,
	RuntimeAutoContinueEvaluateResponse,
	RuntimeAutoContinueNudgeAckRequest,
	RuntimeAutoContinueSettings,
	RuntimeAutoContinueSettingsSaveRequest,
	RuntimeBaseBranchReconcileRequest,
	RuntimeBaseBranchSyncRequest,
	RuntimeBaseBranchSyncResponse,
	RuntimeBranchReconcileWorktreeAbortRequest,
	RuntimeBranchReconcileWorktreeAbortResponse,
	RuntimeBranchReconcileWorktreeLandRequest,
	RuntimeBranchReconcileWorktreeLandResponse,
	RuntimeBranchReconcileWorktreePrepareResponse,
	RuntimeClineAccountBalanceResponse,
	RuntimeClineAccountOrganizationsResponse,
	RuntimeClineAccountProfileResponse,
	RuntimeClineAccountSwitchRequest,
	RuntimeClineAccountSwitchResponse,
	RuntimeClineAddProviderRequest,
	RuntimeClineAddProviderResponse,
	RuntimeClineDeviceAuthCompleteRequest,
	RuntimeClineDeviceAuthCompleteResponse,
	RuntimeClineDeviceAuthStartResponse,
	RuntimeClineKanbanAccessResponse,
	RuntimeClineMcpAuthStatusResponse,
	RuntimeClineMcpOAuthRequest,
	RuntimeClineMcpOAuthResponse,
	RuntimeClineMcpSettingsResponse,
	RuntimeClineMcpSettingsSaveRequest,
	RuntimeClineMcpSettingsSaveResponse,
	RuntimeClineOauthLoginRequest,
	RuntimeClineOauthLoginResponse,
	RuntimeClineProviderCatalogResponse,
	RuntimeClineProviderModelsRequest,
	RuntimeClineProviderModelsResponse,
	RuntimeClineProviderSettingsSaveRequest,
	RuntimeClineProviderSettingsSaveResponse,
	RuntimeClineRulesAppendResponse,
	RuntimeClineUpdateProviderRequest,
	RuntimeClineUpdateProviderResponse,
	RuntimeCommandRunRequest,
	RuntimeCommandRunResponse,
	RuntimeConfigResponse,
	RuntimeConfigSaveRequest,
	RuntimeDebugResetAllStateResponse,
	RuntimeDirectoryListRequest,
	RuntimeDirectoryListResponse,
	RuntimeFeaturebaseTokenResponse,
	RuntimeGitCheckoutRequest,
	RuntimeGitCheckoutResponse,
	RuntimeGitCommitDiffRequest,
	RuntimeGitCommitDiffResponse,
	RuntimeGitDiscardResponse,
	RuntimeGitLogRequest,
	RuntimeGitLogResponse,
	RuntimeGitRefsResponse,
	RuntimeGitSummaryResponse,
	RuntimeGitSyncAction,
	RuntimeGitSyncResponse,
	RuntimeGlobalDistillResponse,
	RuntimeGlobalMemoryJobResponse,
	RuntimeGlobalMemoryResponse,
	RuntimeGlobalMemorySaveRequest,
	RuntimeGlobalMemorySettingsSaveRequest,
	RuntimeGlobalShorthandSaveRequest,
	RuntimeGlobalShorthandSaveResult,
	RuntimeHookIngestRequest,
	RuntimeHookIngestResponse,
	RuntimeLinkedCheckoutPublishRequest,
	RuntimeLinkedCheckoutPublishResponse,
	RuntimeLinkedCheckoutsResponse,
	RuntimeLinkedCheckoutTaskRequest,
	RuntimeLinkedCheckoutToggleRequest,
	RuntimeLinkedProjectsResponse,
	RuntimeLinkedProjectsSaveRequest,
	RuntimeNewProjectSettings,
	RuntimeNewProjectSettingsSaveRequest,
	RuntimeOpenFileRequest,
	RuntimeOpenFileResponse,
	RuntimeProjectAddRequest,
	RuntimeProjectAddResponse,
	RuntimeProjectDirectoryPickerResponse,
	RuntimeProjectMemoryJobResponse,
	RuntimeProjectMemoryPrompts,
	RuntimeProjectMemoryPromptsSaveRequest,
	RuntimeProjectMemoryResponse,
	RuntimeProjectMemorySaveRequest,
	RuntimeProjectMemorySettingsSaveRequest,
	RuntimeProjectRemoveRequest,
	RuntimeProjectRemoveResponse,
	RuntimeProjectsResponse,
	RuntimeQueuedTurnSetRequest,
	RuntimeRunUpdateResponse,
	RuntimeSecretOptionsResponse,
	RuntimeSecretProviderId,
	RuntimeSecretsSaveRequest,
	RuntimeSecretsSettings,
	RuntimeSecretTestRequest,
	RuntimeSecretTestResponse,
	RuntimeShellSessionStartRequest,
	RuntimeShellSessionStartResponse,
	RuntimeSkillRemoveResponse,
	RuntimeSkillResponse,
	RuntimeSkillSaveRequest,
	RuntimeSkillSaveResponse,
	RuntimeSkillsResponse,
	RuntimeSlashCommandsResponse,
	RuntimeTaskAutoContinueSuppressionRequest,
	RuntimeTaskChatAbortRequest,
	RuntimeTaskChatAbortResponse,
	RuntimeTaskChatCancelRequest,
	RuntimeTaskChatCancelResponse,
	RuntimeTaskChatForkRequest,
	RuntimeTaskChatForkResponse,
	RuntimeTaskChatMessagesRequest,
	RuntimeTaskChatMessagesResponse,
	RuntimeTaskChatProngSwitchRequest,
	RuntimeTaskChatProngSwitchResponse,
	RuntimeTaskChatPruneRequest,
	RuntimeTaskChatPruneResponse,
	RuntimeTaskChatReloadRequest,
	RuntimeTaskChatReloadResponse,
	RuntimeTaskChatSendRequest,
	RuntimeTaskChatSendResponse,
	RuntimeTaskContextCompactRequest,
	RuntimeTaskContextCompactResponse,
	RuntimeTaskGuardConfirmRequest,
	RuntimeTaskGuardConfirmResponse,
	RuntimeTaskLandRequest,
	RuntimeTaskLandResponse,
	RuntimeTaskLandStatusRequest,
	RuntimeTaskLandStatusResponse,
	RuntimeTaskSecretGrants,
	RuntimeTaskSecretGrantsSaveRequest,
	RuntimeTaskSessionInputRequest,
	RuntimeTaskSessionInputResponse,
	RuntimeTaskSessionLivenessRequest,
	RuntimeTaskSessionLivenessResponse,
	RuntimeTaskSessionStartRequest,
	RuntimeTaskSessionStartResponse,
	RuntimeTaskSessionStopRequest,
	RuntimeTaskSessionStopResponse,
	RuntimeTaskTimeBeforeTaskRequest,
	RuntimeTaskTimeFinalizeRequest,
	RuntimeTaskTimeResponse,
	RuntimeTaskTimeViewRequest,
	RuntimeTaskTimeViewResponse,
	RuntimeTaskWorkspaceInfoRequest,
	RuntimeTaskWorkspaceInfoResponse,
	RuntimeTimeTrackingSettings,
	RuntimeTimeTrackingSettingsSaveRequest,
	RuntimeTurnGuardSettings,
	RuntimeTurnGuardSettingsSaveRequest,
	RuntimeUpdateStatusResponse,
	RuntimeUsageOverviewRequest,
	RuntimeUsageOverviewResponse,
	RuntimeWorkspaceChangesRequest,
	RuntimeWorkspaceChangesResponse,
	RuntimeWorkspaceFileSearchRequest,
	RuntimeWorkspaceFileSearchResponse,
	RuntimeWorkspaceStateNotifyResponse,
	RuntimeWorkspaceStateResponse,
	RuntimeWorkspaceStateSaveRequest,
	RuntimeWorktreeDeleteRequest,
	RuntimeWorktreeDeleteResponse,
	RuntimeWorktreeEnsureRequest,
	RuntimeWorktreeEnsureResponse,
	RuntimeZohoPublishRequest,
	RuntimeZohoPublishResponse,
	ZohoOptionList,
	ZohoOptionListRequest,
	ZohoSprintsAuthorizeUrl,
	ZohoSprintsConnection,
	ZohoSprintsConnectionSaveRequest,
	ZohoSprintsConnectRequest,
	ZohoSprintsConnectResponse,
	ZohoSprintsMapping,
	ZohoSprintsProjectMappingRequest,
	ZohoSprintsTaskItemRequest,
} from "../core/api-contract";
import {
	runtimeArchiveCompactResponseSchema,
	runtimeArchivePolicySaveRequestSchema,
	runtimeArchivePolicySchema,
	runtimeArchivePruneRequestSchema,
	runtimeArchivePruneResponseSchema,
	runtimeArchiveWorkspaceStatsSchema,
	runtimeAutoContinueDiagnosticsSchema,
	runtimeAutoContinueEvaluateRequestSchema,
	runtimeAutoContinueEvaluateResponseSchema,
	runtimeAutoContinueNudgeAckRequestSchema,
	runtimeAutoContinueSettingsSaveRequestSchema,
	runtimeAutoContinueSettingsSchema,
	runtimeBaseBranchReconcileRequestSchema,
	runtimeBaseBranchSyncRequestSchema,
	runtimeBaseBranchSyncResponseSchema,
	runtimeBranchReconcileWorktreeAbortRequestSchema,
	runtimeBranchReconcileWorktreeAbortResponseSchema,
	runtimeBranchReconcileWorktreeLandRequestSchema,
	runtimeBranchReconcileWorktreeLandResponseSchema,
	runtimeBranchReconcileWorktreePrepareResponseSchema,
	runtimeClineAccountBalanceResponseSchema,
	runtimeClineAccountOrganizationsResponseSchema,
	runtimeClineAccountProfileResponseSchema,
	runtimeClineAccountSwitchRequestSchema,
	runtimeClineAccountSwitchResponseSchema,
	runtimeClineAddProviderRequestSchema,
	runtimeClineAddProviderResponseSchema,
	runtimeClineDeviceAuthCompleteRequestSchema,
	runtimeClineDeviceAuthCompleteResponseSchema,
	runtimeClineDeviceAuthStartResponseSchema,
	runtimeClineKanbanAccessResponseSchema,
	runtimeClineMcpAuthStatusResponseSchema,
	runtimeClineMcpOAuthRequestSchema,
	runtimeClineMcpOAuthResponseSchema,
	runtimeClineMcpSettingsResponseSchema,
	runtimeClineMcpSettingsSaveRequestSchema,
	runtimeClineMcpSettingsSaveResponseSchema,
	runtimeClineOauthLoginRequestSchema,
	runtimeClineOauthLoginResponseSchema,
	runtimeClineProviderCatalogResponseSchema,
	runtimeClineProviderModelsRequestSchema,
	runtimeClineProviderModelsResponseSchema,
	runtimeClineProviderSettingsSaveRequestSchema,
	runtimeClineProviderSettingsSaveResponseSchema,
	runtimeClineRulesAppendRequestSchema,
	runtimeClineRulesAppendResponseSchema,
	runtimeClineUpdateProviderRequestSchema,
	runtimeClineUpdateProviderResponseSchema,
	runtimeCommandRunRequestSchema,
	runtimeCommandRunResponseSchema,
	runtimeConfigResponseSchema,
	runtimeConfigSaveRequestSchema,
	runtimeDebugResetAllStateResponseSchema,
	runtimeDirectoryListRequestSchema,
	runtimeDirectoryListResponseSchema,
	runtimeFeaturebaseTokenResponseSchema,
	runtimeGitCheckoutRequestSchema,
	runtimeGitCheckoutResponseSchema,
	runtimeGitCommitDiffRequestSchema,
	runtimeGitCommitDiffResponseSchema,
	runtimeGitDiscardResponseSchema,
	runtimeGitLogRequestSchema,
	runtimeGitLogResponseSchema,
	runtimeGitRefsResponseSchema,
	runtimeGitSummaryResponseSchema,
	runtimeGitSyncActionSchema,
	runtimeGitSyncResponseSchema,
	runtimeGlobalDistillResponseSchema,
	runtimeGlobalMemoryAppendRequestSchema,
	runtimeGlobalMemoryJobResponseSchema,
	runtimeGlobalMemoryResponseSchema,
	runtimeGlobalMemorySaveRequestSchema,
	runtimeGlobalMemorySettingsSaveRequestSchema,
	runtimeGlobalShorthandRemoveRequestSchema,
	runtimeGlobalShorthandSaveRequestSchema,
	runtimeGlobalShorthandSaveResultSchema,
	runtimeHandoffTaskStatusRequestSchema,
	runtimeHandoffTaskStatusResponseSchema,
	runtimeHandoffWatchRequestSchema,
	runtimeHookIngestRequestSchema,
	runtimeHookIngestResponseSchema,
	runtimeLinkedCheckoutPublishRequestSchema,
	runtimeLinkedCheckoutPublishResponseSchema,
	runtimeLinkedCheckoutsResponseSchema,
	runtimeLinkedCheckoutTaskRequestSchema,
	runtimeLinkedCheckoutToggleRequestSchema,
	runtimeLinkedProjectsResponseSchema,
	runtimeLinkedProjectsSaveRequestSchema,
	runtimeNewProjectSettingsSaveRequestSchema,
	runtimeNewProjectSettingsSchema,
	runtimeOpenFileRequestSchema,
	runtimeOpenFileResponseSchema,
	runtimeProjectAddRequestSchema,
	runtimeProjectAddResponseSchema,
	runtimeProjectDirectoryPickerResponseSchema,
	runtimeProjectMemoryAppendRequestSchema,
	runtimeProjectMemoryJobResponseSchema,
	runtimeProjectMemoryPromptsSaveRequestSchema,
	runtimeProjectMemoryPromptsSchema,
	runtimeProjectMemoryResponseSchema,
	runtimeProjectMemorySaveRequestSchema,
	runtimeProjectMemorySettingsSaveRequestSchema,
	runtimeProjectRemoveRequestSchema,
	runtimeProjectRemoveResponseSchema,
	runtimeProjectsResponseSchema,
	runtimeQueuedTurnSetRequestSchema,
	runtimeRunUpdateResponseSchema,
	runtimeSecretOptionsResponseSchema,
	runtimeSecretProviderIdSchema,
	runtimeSecretsSaveRequestSchema,
	runtimeSecretsSettingsSchema,
	runtimeSecretTestRequestSchema,
	runtimeSecretTestResponseSchema,
	runtimeShellSessionStartRequestSchema,
	runtimeShellSessionStartResponseSchema,
	runtimeSkillLookupRequestSchema,
	runtimeSkillRemoveResponseSchema,
	runtimeSkillResponseSchema,
	runtimeSkillSaveRequestSchema,
	runtimeSkillSaveResponseSchema,
	runtimeSkillsResponseSchema,
	runtimeSlashCommandsResponseSchema,
	runtimeTaskAutoContinueSuppressionRequestSchema,
	runtimeTaskChatAbortRequestSchema,
	runtimeTaskChatAbortResponseSchema,
	runtimeTaskChatCancelRequestSchema,
	runtimeTaskChatCancelResponseSchema,
	runtimeTaskChatForkRequestSchema,
	runtimeTaskChatForkResponseSchema,
	runtimeTaskChatMessagesRequestSchema,
	runtimeTaskChatMessagesResponseSchema,
	runtimeTaskChatProngSwitchRequestSchema,
	runtimeTaskChatProngSwitchResponseSchema,
	runtimeTaskChatPruneRequestSchema,
	runtimeTaskChatPruneResponseSchema,
	runtimeTaskChatReloadRequestSchema,
	runtimeTaskChatReloadResponseSchema,
	runtimeTaskChatSendRequestSchema,
	runtimeTaskChatSendResponseSchema,
	runtimeTaskContextCompactRequestSchema,
	runtimeTaskContextCompactResponseSchema,
	runtimeTaskGuardConfirmRequestSchema,
	runtimeTaskGuardConfirmResponseSchema,
	runtimeTaskLandRequestSchema,
	runtimeTaskLandResponseSchema,
	runtimeTaskLandStatusRequestSchema,
	runtimeTaskLandStatusResponseSchema,
	runtimeTaskSecretGrantsSaveRequestSchema,
	runtimeTaskSecretGrantsSchema,
	runtimeTaskSessionInputRequestSchema,
	runtimeTaskSessionInputResponseSchema,
	runtimeTaskSessionLivenessRequestSchema,
	runtimeTaskSessionLivenessResponseSchema,
	runtimeTaskSessionStartRequestSchema,
	runtimeTaskSessionStartResponseSchema,
	runtimeTaskSessionStopRequestSchema,
	runtimeTaskSessionStopResponseSchema,
	runtimeTaskTimeBeforeTaskRequestSchema,
	runtimeTaskTimeFinalizeRequestSchema,
	runtimeTaskTimeFinalizeResponseSchema,
	runtimeTaskTimeGetRequestSchema,
	runtimeTaskTimeResponseSchema,
	runtimeTaskTimeViewRequestSchema,
	runtimeTaskTimeViewResponseSchema,
	runtimeTaskWorkspaceInfoRequestSchema,
	runtimeTaskWorkspaceInfoResponseSchema,
	runtimeTimeTrackingSettingsSaveRequestSchema,
	runtimeTimeTrackingSettingsSchema,
	runtimeTurnGuardSettingsSaveRequestSchema,
	runtimeTurnGuardSettingsSchema,
	runtimeUpdateStatusResponseSchema,
	runtimeUsageOverviewRequestSchema,
	runtimeUsageOverviewResponseSchema,
	runtimeWorkspaceChangesRequestSchema,
	runtimeWorkspaceChangesResponseSchema,
	runtimeWorkspaceFileSearchRequestSchema,
	runtimeWorkspaceFileSearchResponseSchema,
	runtimeWorkspaceStateNotifyResponseSchema,
	runtimeWorkspaceStateResponseSchema,
	runtimeWorkspaceStateSaveRequestSchema,
	runtimeWorktreeDeleteRequestSchema,
	runtimeWorktreeDeleteResponseSchema,
	runtimeWorktreeEnsureRequestSchema,
	runtimeWorktreeEnsureResponseSchema,
	runtimeZohoPublishRequestSchema,
	runtimeZohoPublishResponseSchema,
	zohoOptionListRequestSchema,
	zohoOptionListSchema,
	zohoSprintsAuthorizeUrlSchema,
	zohoSprintsConnectionSaveRequestSchema,
	zohoSprintsConnectionSchema,
	zohoSprintsConnectRequestSchema,
	zohoSprintsConnectResponseSchema,
	zohoSprintsMappingSchema,
	zohoSprintsProjectMappingRequestSchema,
	zohoSprintsTaskItemRequestSchema,
} from "../core/api-contract";
import { readHandoffTaskStatuses, watchHandoffTargets } from "../state/task-handoff-tracking";

export interface RuntimeTrpcWorkspaceScope {
	workspaceId: string;
	workspacePath: string;
}

export interface RuntimeTrpcContext {
	requestedWorkspaceId: string | null;
	workspaceScope: RuntimeTrpcWorkspaceScope | null;
	runtimeApi: {
		loadConfig: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeConfigResponse>;
		saveConfig: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeConfigSaveRequest,
		) => Promise<RuntimeConfigResponse>;
		getAutoContinueSettings: () => Promise<RuntimeAutoContinueSettings>;
		saveAutoContinueSettings: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeAutoContinueSettingsSaveRequest,
		) => Promise<RuntimeAutoContinueSettings>;
		getTurnGuardSettings: () => Promise<RuntimeTurnGuardSettings>;
		saveTurnGuardSettings: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeTurnGuardSettingsSaveRequest,
		) => Promise<RuntimeTurnGuardSettings>;
		/** The user's answer to a pending turn guard; grants the allowance and clears the question. */
		confirmTaskGuard: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskGuardConfirmRequest,
		) => Promise<RuntimeTaskGuardConfirmResponse>;
		evaluateAutoContinue: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeAutoContinueEvaluateRequest,
		) => Promise<RuntimeAutoContinueEvaluateResponse>;
		getAutoContinueDiagnostics: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeAutoContinueDiagnostics>;
		acknowledgeAutoContinueNudge: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeAutoContinueNudgeAckRequest,
		) => Promise<boolean>;
		/** Turns auto-continue off (or back on) for one task; the flag rides the session summary. */
		setQueuedTurn: (scope: RuntimeTrpcWorkspaceScope | null, input: RuntimeQueuedTurnSetRequest) => Promise<boolean>;
		setTaskAutoContinueDisabled: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeTaskAutoContinueSuppressionRequest,
		) => Promise<boolean>;
		saveClineProviderSettings: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeClineProviderSettingsSaveRequest,
		) => Promise<RuntimeClineProviderSettingsSaveResponse>;
		addClineProvider: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeClineAddProviderRequest,
		) => Promise<RuntimeClineAddProviderResponse>;
		updateClineProvider: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeClineUpdateProviderRequest,
		) => Promise<RuntimeClineUpdateProviderResponse>;
		startTaskSession: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskSessionStartRequest,
		) => Promise<RuntimeTaskSessionStartResponse>;
		stopTaskSession: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskSessionStopRequest,
		) => Promise<RuntimeTaskSessionStopResponse>;
		getTaskSessionLiveness: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskSessionLivenessRequest,
		) => Promise<RuntimeTaskSessionLivenessResponse>;
		sendTaskSessionInput: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskSessionInputRequest,
		) => Promise<RuntimeTaskSessionInputResponse>;
		getTaskChatMessages: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskChatMessagesRequest,
		) => Promise<RuntimeTaskChatMessagesResponse>;
		getClineSlashCommands: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeSlashCommandsResponse>;
		sendTaskChatMessage: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskChatSendRequest,
		) => Promise<RuntimeTaskChatSendResponse>;
		/** Branches this task's conversation at one of its user turns, keeping the old prong. */
		forkTaskChatSession: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskChatForkRequest,
		) => Promise<RuntimeTaskChatForkResponse>;
		/** Opens another prong of this task's conversation. */
		switchTaskChatProng: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskChatProngSwitchRequest,
		) => Promise<RuntimeTaskChatProngSwitchResponse>;
		/** Resets the task to just before one of its user turns, removing that turn and its tail. */
		pruneTaskChatSession: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskChatPruneRequest,
		) => Promise<RuntimeTaskChatPruneResponse>;
		reloadTaskChatSession: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskChatReloadRequest,
		) => Promise<RuntimeTaskChatReloadResponse>;
		/** Compacts this task's conversation on the user's click ("Compact now" beside the meter). */
		compactTaskSession: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskContextCompactRequest,
		) => Promise<RuntimeTaskContextCompactResponse>;
		abortTaskChatTurn: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskChatAbortRequest,
		) => Promise<RuntimeTaskChatAbortResponse>;
		cancelTaskChatTurn: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskChatCancelRequest,
		) => Promise<RuntimeTaskChatCancelResponse>;
		getClineProviderCatalog: (
			scope: RuntimeTrpcWorkspaceScope | null,
		) => Promise<RuntimeClineProviderCatalogResponse>;
		getClineAccountProfile: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeClineAccountProfileResponse>;
		getClineKanbanAccess: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeClineKanbanAccessResponse>;
		getFeaturebaseToken: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeFeaturebaseTokenResponse>;
		getClineAccountBalance: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeClineAccountBalanceResponse>;
		getClineAccountOrganizations: (
			scope: RuntimeTrpcWorkspaceScope | null,
		) => Promise<RuntimeClineAccountOrganizationsResponse>;
		switchClineAccount: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeClineAccountSwitchRequest,
		) => Promise<RuntimeClineAccountSwitchResponse>;
		getClineProviderModels: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeClineProviderModelsRequest,
		) => Promise<RuntimeClineProviderModelsResponse>;
		runClineProviderOAuthLogin: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeClineOauthLoginRequest,
		) => Promise<RuntimeClineOauthLoginResponse>;
		startClineDeviceAuth: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeClineDeviceAuthStartResponse>;
		completeClineDeviceAuth: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeClineDeviceAuthCompleteRequest,
		) => Promise<RuntimeClineDeviceAuthCompleteResponse>;
		getClineMcpAuthStatuses: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeClineMcpAuthStatusResponse>;
		runClineMcpServerOAuth: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeClineMcpOAuthRequest,
		) => Promise<RuntimeClineMcpOAuthResponse>;
		getClineMcpSettings: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeClineMcpSettingsResponse>;
		saveClineMcpSettings: (
			scope: RuntimeTrpcWorkspaceScope | null,
			input: RuntimeClineMcpSettingsSaveRequest,
		) => Promise<RuntimeClineMcpSettingsSaveResponse>;
		startShellSession: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeShellSessionStartRequest,
		) => Promise<RuntimeShellSessionStartResponse>;
		runCommand: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeCommandRunRequest,
		) => Promise<RuntimeCommandRunResponse>;
		resetAllState: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeDebugResetAllStateResponse>;
		openFile: (input: RuntimeOpenFileRequest) => Promise<RuntimeOpenFileResponse>;
		getUpdateStatus: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeUpdateStatusResponse>;
		runUpdateNow: (scope: RuntimeTrpcWorkspaceScope | null) => Promise<RuntimeRunUpdateResponse>;
	};
	workspaceApi: {
		loadGitSummary: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskWorkspaceInfoRequest | null,
		) => Promise<RuntimeGitSummaryResponse>;
		runGitSyncAction: (
			scope: RuntimeTrpcWorkspaceScope,
			input: { action: RuntimeGitSyncAction },
		) => Promise<RuntimeGitSyncResponse>;
		checkoutGitBranch: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeGitCheckoutRequest,
		) => Promise<RuntimeGitCheckoutResponse>;
		syncBaseBranch: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeBaseBranchSyncRequest,
		) => Promise<RuntimeBaseBranchSyncResponse>;
		autosyncBaseBranch: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeBaseBranchSyncRequest,
		) => Promise<RuntimeBaseBranchSyncResponse>;
		landTask: (scope: RuntimeTrpcWorkspaceScope, input: RuntimeTaskLandRequest) => Promise<RuntimeTaskLandResponse>;
		getTaskLandStatus: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskLandStatusRequest,
		) => Promise<RuntimeTaskLandStatusResponse>;
		reconcileBaseBranch: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeBaseBranchReconcileRequest,
		) => Promise<RuntimeBaseBranchSyncResponse>;
		prepareBranchReconcileWorktree: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeBaseBranchReconcileRequest,
		) => Promise<RuntimeBranchReconcileWorktreePrepareResponse>;
		landBranchReconcileWorktree: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeBranchReconcileWorktreeLandRequest,
		) => Promise<RuntimeBranchReconcileWorktreeLandResponse>;
		abortBranchReconcileWorktree: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeBranchReconcileWorktreeAbortRequest,
		) => Promise<RuntimeBranchReconcileWorktreeAbortResponse>;
		discardGitChanges: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskWorkspaceInfoRequest | null,
		) => Promise<RuntimeGitDiscardResponse>;
		loadChanges: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeWorkspaceChangesRequest,
		) => Promise<RuntimeWorkspaceChangesResponse>;
		ensureWorktree: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeWorktreeEnsureRequest,
		) => Promise<RuntimeWorktreeEnsureResponse>;
		deleteWorktree: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeWorktreeDeleteRequest,
		) => Promise<RuntimeWorktreeDeleteResponse>;
		loadTaskContext: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskWorkspaceInfoRequest,
		) => Promise<RuntimeTaskWorkspaceInfoResponse>;
		searchFiles: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeWorkspaceFileSearchRequest,
		) => Promise<RuntimeWorkspaceFileSearchResponse>;
		loadState: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeWorkspaceStateResponse>;
		notifyStateUpdated: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeWorkspaceStateNotifyResponse>;
		saveState: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeWorkspaceStateSaveRequest,
		) => Promise<RuntimeWorkspaceStateResponse>;
		loadWorkspaceChanges: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeWorkspaceChangesResponse>;
		loadGitLog: (scope: RuntimeTrpcWorkspaceScope, input: RuntimeGitLogRequest) => Promise<RuntimeGitLogResponse>;
		loadGitRefs: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskWorkspaceInfoRequest | null,
		) => Promise<RuntimeGitRefsResponse>;
		loadCommitDiff: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeGitCommitDiffRequest,
		) => Promise<RuntimeGitCommitDiffResponse>;
		loadLinkedProjects: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeLinkedProjectsResponse>;
		saveLinkedProjects: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeLinkedProjectsSaveRequest,
		) => Promise<RuntimeLinkedProjectsResponse>;
		loadLinkedCheckouts: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeLinkedCheckoutTaskRequest,
		) => Promise<RuntimeLinkedCheckoutsResponse>;
		setLinkedCheckoutEnabled: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeLinkedCheckoutToggleRequest,
		) => Promise<RuntimeLinkedCheckoutsResponse>;
		publishLinkedCheckouts: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeLinkedCheckoutPublishRequest,
		) => Promise<RuntimeLinkedCheckoutPublishResponse>;
	};
	projectsApi: {
		listProjects: (preferredWorkspaceId: string | null) => Promise<RuntimeProjectsResponse>;
		getNewProjectSettings: () => Promise<RuntimeNewProjectSettings>;
		saveNewProjectSettings: (input: RuntimeNewProjectSettingsSaveRequest) => Promise<RuntimeNewProjectSettings>;
		addProject: (
			preferredWorkspaceId: string | null,
			input: RuntimeProjectAddRequest,
		) => Promise<RuntimeProjectAddResponse>;
		removeProject: (
			preferredWorkspaceId: string | null,
			input: RuntimeProjectRemoveRequest,
		) => Promise<RuntimeProjectRemoveResponse>;
		pickProjectDirectory: (preferredWorkspaceId: string | null) => Promise<RuntimeProjectDirectoryPickerResponse>;
		listDirectoryContents: (
			preferredWorkspaceId: string | null,
			input: RuntimeDirectoryListRequest,
		) => Promise<RuntimeDirectoryListResponse>;
	};
	hooksApi: {
		ingest: (input: RuntimeHookIngestRequest) => Promise<RuntimeHookIngestResponse>;
	};
	timeTrackingApi: {
		getTaskTime: (scope: RuntimeTrpcWorkspaceScope, taskId: string) => Promise<RuntimeTaskTimeResponse>;
		recordTaskView: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskTimeViewRequest,
		) => Promise<RuntimeTaskTimeViewResponse>;
		recordBeforeTaskTime: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskTimeBeforeTaskRequest,
		) => Promise<RuntimeTaskTimeViewResponse>;
		getSettings: () => Promise<RuntimeTimeTrackingSettings>;
		saveSettings: (input: RuntimeTimeTrackingSettingsSaveRequest) => Promise<RuntimeTimeTrackingSettings>;
		prepareFinalize: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeTaskTimeFinalizeRequest,
		) => Promise<{ prompt: string | null; reason: string | null }>;
	};
	/**
	 * Publishing a finalized time report into Zoho Sprints. The connection is machine-wide; only the
	 * publish is workspace-scoped, because the mapping and the task record are.
	 */
	zohoSprintsApi: {
		getConnection: () => Promise<ZohoSprintsConnection>;
		saveConnection: (input: ZohoSprintsConnectionSaveRequest) => Promise<ZohoSprintsConnection>;
		getAuthorizeUrl: () => Promise<ZohoSprintsAuthorizeUrl>;
		connect: (input: ZohoSprintsConnectRequest) => Promise<ZohoSprintsConnectResponse>;
		publish: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeZohoPublishRequest,
		) => Promise<RuntimeZohoPublishResponse>;
	};
	/** Picker data and the project/item mapping that the publish needs. */
	zohoSprintsCatalogApi: {
		listTeams: () => Promise<ZohoOptionList>;
		listProjects: () => Promise<ZohoOptionList>;
		listUsers: (scope: RuntimeTrpcWorkspaceScope) => Promise<ZohoOptionList>;
		listSprints: (scope: RuntimeTrpcWorkspaceScope) => Promise<ZohoOptionList>;
		listItems: (scope: RuntimeTrpcWorkspaceScope, input: ZohoOptionListRequest) => Promise<ZohoOptionList>;
		getMapping: (scope: RuntimeTrpcWorkspaceScope, taskId: string | null) => Promise<ZohoSprintsMapping>;
		saveProjectMapping: (
			scope: RuntimeTrpcWorkspaceScope,
			input: ZohoSprintsProjectMappingRequest,
		) => Promise<ZohoSprintsMapping>;
		saveTaskItem: (
			scope: RuntimeTrpcWorkspaceScope,
			input: ZohoSprintsTaskItemRequest,
		) => Promise<ZohoSprintsMapping>;
	};
	/**
	 * Machine-wide spend and throughput from the usage ledger. Deliberately not workspace-scoped:
	 * "what did I spend today" is a question about this install, not about the open project.
	 */
	usageApi: {
		getOverview: (input: RuntimeUsageOverviewRequest) => Promise<RuntimeUsageOverviewResponse>;
	};
	/**
	 * Machine-wide credential bindings (`~/.cline/kanban/secrets.json`), also not workspace-scoped:
	 * which store holds a key is a property of this install. Value-free by design — `test` returns a
	 * verdict, never a secret.
	 */
	secretsApi: {
		getSettings: () => Promise<RuntimeSecretsSettings>;
		saveSettings: (input: RuntimeSecretsSaveRequest) => Promise<RuntimeSecretsSettings>;
		test: (input: RuntimeSecretTestRequest) => Promise<RuntimeSecretTestResponse>;
		listOptions: (provider: RuntimeSecretProviderId) => Promise<RuntimeSecretOptionsResponse>;
		getTaskGrants: (taskId: string) => Promise<RuntimeTaskSecretGrants>;
		saveTaskGrants: (input: RuntimeTaskSecretGrantsSaveRequest) => Promise<RuntimeTaskSecretGrants>;
	};
	memoryApi: {
		getProjectMemory: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeProjectMemoryResponse>;
		saveProjectMemory: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeProjectMemorySaveRequest,
		) => Promise<RuntimeProjectMemoryResponse>;
		appendProjectMemory: (scope: RuntimeTrpcWorkspaceScope, text: string) => Promise<RuntimeProjectMemoryResponse>;
		saveProjectMemorySettings: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeProjectMemorySettingsSaveRequest,
		) => Promise<RuntimeProjectMemoryResponse>;
		getProjectMemoryPrompts: () => Promise<RuntimeProjectMemoryPrompts>;
		saveProjectMemoryPrompts: (input: RuntimeProjectMemoryPromptsSaveRequest) => Promise<RuntimeProjectMemoryPrompts>;
		consolidateProjectMemory: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeProjectMemoryJobResponse>;
		compactProjectMemory: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeProjectMemoryJobResponse>;
		getGlobalMemory: () => Promise<RuntimeGlobalMemoryResponse>;
		saveGlobalMemory: (input: RuntimeGlobalMemorySaveRequest) => Promise<RuntimeGlobalMemoryResponse>;
		appendGlobalMemory: (text: string) => Promise<RuntimeGlobalMemoryResponse>;
		saveGlobalMemorySettings: (input: RuntimeGlobalMemorySettingsSaveRequest) => Promise<RuntimeGlobalMemoryResponse>;
		setGlobalShorthand: (input: RuntimeGlobalShorthandSaveRequest) => Promise<RuntimeGlobalShorthandSaveResult>;
		removeGlobalShorthand: (shorthand: string) => Promise<RuntimeGlobalMemoryResponse>;
		consolidateGlobalMemory: () => Promise<RuntimeGlobalMemoryJobResponse>;
		compactGlobalMemory: () => Promise<RuntimeGlobalMemoryJobResponse>;
		distillGlobalMemory: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeGlobalDistillResponse>;
		appendRulesToClineRules: (
			scope: RuntimeTrpcWorkspaceScope,
			rules: string,
		) => Promise<RuntimeClineRulesAppendResponse>;
		getArchiveStats: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeArchiveWorkspaceStats>;
		getArchivePolicy: () => Promise<RuntimeArchivePolicy>;
		saveArchivePolicy: (input: RuntimeArchivePolicySaveRequest) => Promise<RuntimeArchivePolicy>;
		pruneArchive: (
			scope: RuntimeTrpcWorkspaceScope,
			input: { olderThanDays: number; apply: boolean },
		) => Promise<RuntimeArchivePruneResponse>;
		compactArchive: (
			scope: RuntimeTrpcWorkspaceScope,
			input: { olderThanDays: number; apply: boolean },
		) => Promise<RuntimeArchiveCompactResponse>;
	};
	skillApi: {
		listSkills: (scope: RuntimeTrpcWorkspaceScope) => Promise<RuntimeSkillsResponse>;
		getSkill: (scope: RuntimeTrpcWorkspaceScope, slug: string) => Promise<RuntimeSkillResponse>;
		saveSkill: (
			scope: RuntimeTrpcWorkspaceScope,
			input: RuntimeSkillSaveRequest,
		) => Promise<RuntimeSkillSaveResponse>;
		removeSkill: (scope: RuntimeTrpcWorkspaceScope, slug: string) => Promise<RuntimeSkillRemoveResponse>;
	};
}

interface RuntimeTrpcContextWithWorkspaceScope extends RuntimeTrpcContext {
	workspaceScope: RuntimeTrpcWorkspaceScope;
}

function readConflictRevision(cause: unknown): number | null {
	if (!cause || typeof cause !== "object" || !("currentRevision" in cause)) {
		return null;
	}
	const revision = (cause as { currentRevision?: unknown }).currentRevision;
	if (typeof revision !== "number") {
		return null;
	}
	return Number.isFinite(revision) ? revision : null;
}

const t = initTRPC.context<RuntimeTrpcContext>().create({
	errorFormatter({ shape, error }) {
		const conflictRevision = error.code === "CONFLICT" ? readConflictRevision(error.cause) : null;
		return {
			...shape,
			data: {
				...shape.data,
				conflictRevision,
			},
		};
	},
});

const workspaceProcedure = t.procedure.use(({ ctx, next }) => {
	if (!ctx.requestedWorkspaceId) {
		throw new TRPCError({
			code: "BAD_REQUEST",
			message: "Missing workspace scope. Include x-kanban-workspace-id header or workspaceId query parameter.",
		});
	}
	if (!ctx.workspaceScope) {
		throw new TRPCError({
			code: "NOT_FOUND",
			message: `Unknown workspace ID: ${ctx.requestedWorkspaceId}`,
		});
	}
	return next({
		ctx: {
			...ctx,
			workspaceScope: ctx.workspaceScope,
		} satisfies RuntimeTrpcContextWithWorkspaceScope,
	});
});

const optionalTaskWorkspaceInfoRequestSchema = runtimeTaskWorkspaceInfoRequestSchema.nullable().optional();
const gitSyncActionInputSchema = z.object({
	action: runtimeGitSyncActionSchema,
});

export const runtimeAppRouter = t.router({
	runtime: t.router({
		getConfig: t.procedure.output(runtimeConfigResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.loadConfig(ctx.workspaceScope);
		}),
		saveConfig: t.procedure
			.input(runtimeConfigSaveRequestSchema)
			.output(runtimeConfigResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.saveConfig(ctx.workspaceScope, input);
			}),
		getAutoContinueSettings: t.procedure.output(runtimeAutoContinueSettingsSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getAutoContinueSettings();
		}),
		saveAutoContinueSettings: t.procedure
			.input(runtimeAutoContinueSettingsSaveRequestSchema)
			.output(runtimeAutoContinueSettingsSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.saveAutoContinueSettings(ctx.workspaceScope, input);
			}),
		// Machine-wide guard settings, like the auto-continue ones: they describe how this install
		// treats a running agent, not a property of one project.
		getTurnGuardSettings: t.procedure.output(runtimeTurnGuardSettingsSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getTurnGuardSettings();
		}),
		saveTurnGuardSettings: t.procedure
			.input(runtimeTurnGuardSettingsSaveRequestSchema)
			.output(runtimeTurnGuardSettingsSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.saveTurnGuardSettings(ctx.workspaceScope, input);
			}),
		// A confirmation raises the allowance; resuming is the ordinary Continue, so one click in the
		// UI is two calls that cannot race into the same session.
		confirmTaskGuard: workspaceProcedure
			.input(runtimeTaskGuardConfirmRequestSchema)
			.output(runtimeTaskGuardConfirmResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.confirmTaskGuard(ctx.workspaceScope, input);
			}),
		evaluateAutoContinue: t.procedure
			.input(runtimeAutoContinueEvaluateRequestSchema)
			.output(runtimeAutoContinueEvaluateResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.evaluateAutoContinue(ctx.workspaceScope, input);
			}),
		getAutoContinueDiagnostics: workspaceProcedure
			.output(runtimeAutoContinueDiagnosticsSchema)
			.query(async ({ ctx }) => {
				return await ctx.runtimeApi.getAutoContinueDiagnostics(ctx.workspaceScope);
			}),
		acknowledgeAutoContinueNudge: workspaceProcedure
			.input(runtimeAutoContinueNudgeAckRequestSchema)
			.output(z.boolean())
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.acknowledgeAutoContinueNudge(ctx.workspaceScope, input);
			}),
		setQueuedTurn: workspaceProcedure
			.input(runtimeQueuedTurnSetRequestSchema)
			.output(z.boolean())
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.setQueuedTurn(ctx.workspaceScope, input);
			}),
		setTaskAutoContinueDisabled: workspaceProcedure
			.input(runtimeTaskAutoContinueSuppressionRequestSchema)
			.output(z.boolean())
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.setTaskAutoContinueDisabled(ctx.workspaceScope, input);
			}),
		saveClineProviderSettings: t.procedure
			.input(runtimeClineProviderSettingsSaveRequestSchema)
			.output(runtimeClineProviderSettingsSaveResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.saveClineProviderSettings(ctx.workspaceScope, input);
			}),
		addClineProvider: t.procedure
			.input(runtimeClineAddProviderRequestSchema)
			.output(runtimeClineAddProviderResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.addClineProvider(ctx.workspaceScope, input);
			}),
		updateClineProvider: t.procedure
			.input(runtimeClineUpdateProviderRequestSchema)
			.output(runtimeClineUpdateProviderResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.updateClineProvider(ctx.workspaceScope, input);
			}),
		startTaskSession: workspaceProcedure
			.input(runtimeTaskSessionStartRequestSchema)
			.output(runtimeTaskSessionStartResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.startTaskSession(ctx.workspaceScope, input);
			}),
		stopTaskSession: workspaceProcedure
			.input(runtimeTaskSessionStopRequestSchema)
			.output(runtimeTaskSessionStopResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.stopTaskSession(ctx.workspaceScope, input);
			}),
		getTaskSessionLiveness: workspaceProcedure
			.input(runtimeTaskSessionLivenessRequestSchema)
			.output(runtimeTaskSessionLivenessResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.runtimeApi.getTaskSessionLiveness(ctx.workspaceScope, input);
			}),
		sendTaskSessionInput: workspaceProcedure
			.input(runtimeTaskSessionInputRequestSchema)
			.output(runtimeTaskSessionInputResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.sendTaskSessionInput(ctx.workspaceScope, input);
			}),
		getTaskChatMessages: workspaceProcedure
			.input(runtimeTaskChatMessagesRequestSchema)
			.output(runtimeTaskChatMessagesResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.runtimeApi.getTaskChatMessages(ctx.workspaceScope, input);
			}),
		getClineSlashCommands: t.procedure.output(runtimeSlashCommandsResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getClineSlashCommands(ctx.workspaceScope);
		}),
		reloadTaskChatSession: workspaceProcedure
			.input(runtimeTaskChatReloadRequestSchema)
			.output(runtimeTaskChatReloadResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.reloadTaskChatSession(ctx.workspaceScope, input);
			}),
		compactTaskSession: workspaceProcedure
			.input(runtimeTaskContextCompactRequestSchema)
			.output(runtimeTaskContextCompactResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.compactTaskSession(ctx.workspaceScope, input);
			}),
		sendTaskChatMessage: workspaceProcedure
			.input(runtimeTaskChatSendRequestSchema)
			.output(runtimeTaskChatSendResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.sendTaskChatMessage(ctx.workspaceScope, input);
			}),
		forkTaskChatSession: workspaceProcedure
			.input(runtimeTaskChatForkRequestSchema)
			.output(runtimeTaskChatForkResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.forkTaskChatSession(ctx.workspaceScope, input);
			}),
		switchTaskChatProng: workspaceProcedure
			.input(runtimeTaskChatProngSwitchRequestSchema)
			.output(runtimeTaskChatProngSwitchResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.switchTaskChatProng(ctx.workspaceScope, input);
			}),
		pruneTaskChatSession: workspaceProcedure
			.input(runtimeTaskChatPruneRequestSchema)
			.output(runtimeTaskChatPruneResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.pruneTaskChatSession(ctx.workspaceScope, input);
			}),
		abortTaskChatTurn: workspaceProcedure
			.input(runtimeTaskChatAbortRequestSchema)
			.output(runtimeTaskChatAbortResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.abortTaskChatTurn(ctx.workspaceScope, input);
			}),
		cancelTaskChatTurn: workspaceProcedure
			.input(runtimeTaskChatCancelRequestSchema)
			.output(runtimeTaskChatCancelResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.cancelTaskChatTurn(ctx.workspaceScope, input);
			}),
		getClineProviderCatalog: t.procedure.output(runtimeClineProviderCatalogResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getClineProviderCatalog(ctx.workspaceScope);
		}),
		getClineAccountProfile: t.procedure.output(runtimeClineAccountProfileResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getClineAccountProfile(ctx.workspaceScope);
		}),
		getClineKanbanAccess: t.procedure.output(runtimeClineKanbanAccessResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getClineKanbanAccess(ctx.workspaceScope);
		}),
		getFeaturebaseToken: t.procedure.output(runtimeFeaturebaseTokenResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getFeaturebaseToken(ctx.workspaceScope);
		}),
		getClineAccountBalance: t.procedure.output(runtimeClineAccountBalanceResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getClineAccountBalance(ctx.workspaceScope);
		}),
		getClineAccountOrganizations: t.procedure
			.output(runtimeClineAccountOrganizationsResponseSchema)
			.query(async ({ ctx }) => {
				return await ctx.runtimeApi.getClineAccountOrganizations(ctx.workspaceScope);
			}),
		switchClineAccount: t.procedure
			.input(runtimeClineAccountSwitchRequestSchema)
			.output(runtimeClineAccountSwitchResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.switchClineAccount(ctx.workspaceScope, input);
			}),
		getClineProviderModels: t.procedure
			.input(runtimeClineProviderModelsRequestSchema)
			.output(runtimeClineProviderModelsResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.runtimeApi.getClineProviderModels(ctx.workspaceScope, input);
			}),
		getClineMcpAuthStatuses: t.procedure.output(runtimeClineMcpAuthStatusResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getClineMcpAuthStatuses(ctx.workspaceScope);
		}),
		runClineMcpServerOAuth: t.procedure
			.input(runtimeClineMcpOAuthRequestSchema)
			.output(runtimeClineMcpOAuthResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.runClineMcpServerOAuth(ctx.workspaceScope, input);
			}),
		getClineMcpSettings: t.procedure.output(runtimeClineMcpSettingsResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getClineMcpSettings(ctx.workspaceScope);
		}),
		saveClineMcpSettings: t.procedure
			.input(runtimeClineMcpSettingsSaveRequestSchema)
			.output(runtimeClineMcpSettingsSaveResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.saveClineMcpSettings(ctx.workspaceScope, input);
			}),
		runClineProviderOAuthLogin: t.procedure
			.input(runtimeClineOauthLoginRequestSchema)
			.output(runtimeClineOauthLoginResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.runClineProviderOAuthLogin(ctx.workspaceScope, input);
			}),
		startClineDeviceAuth: t.procedure.output(runtimeClineDeviceAuthStartResponseSchema).mutation(async ({ ctx }) => {
			return await ctx.runtimeApi.startClineDeviceAuth(ctx.workspaceScope);
		}),
		completeClineDeviceAuth: t.procedure
			.input(runtimeClineDeviceAuthCompleteRequestSchema)
			.output(runtimeClineDeviceAuthCompleteResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.completeClineDeviceAuth(ctx.workspaceScope, input);
			}),
		startShellSession: workspaceProcedure
			.input(runtimeShellSessionStartRequestSchema)
			.output(runtimeShellSessionStartResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.startShellSession(ctx.workspaceScope, input);
			}),
		runCommand: workspaceProcedure
			.input(runtimeCommandRunRequestSchema)
			.output(runtimeCommandRunResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.runCommand(ctx.workspaceScope, input);
			}),
		resetAllState: t.procedure.output(runtimeDebugResetAllStateResponseSchema).mutation(async ({ ctx }) => {
			return await ctx.runtimeApi.resetAllState(ctx.workspaceScope);
		}),
		openFile: t.procedure
			.input(runtimeOpenFileRequestSchema)
			.output(runtimeOpenFileResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.runtimeApi.openFile(input);
			}),
		getUpdateStatus: t.procedure.output(runtimeUpdateStatusResponseSchema).query(async ({ ctx }) => {
			return await ctx.runtimeApi.getUpdateStatus(ctx.workspaceScope);
		}),
		runUpdateNow: t.procedure.output(runtimeRunUpdateResponseSchema).mutation(async ({ ctx }) => {
			return await ctx.runtimeApi.runUpdateNow(ctx.workspaceScope);
		}),
	}),
	workspace: t.router({
		getGitSummary: workspaceProcedure
			.input(optionalTaskWorkspaceInfoRequestSchema)
			.output(runtimeGitSummaryResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.workspaceApi.loadGitSummary(ctx.workspaceScope, input ?? null);
			}),
		runGitSyncAction: workspaceProcedure
			.input(gitSyncActionInputSchema)
			.output(runtimeGitSyncResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.runGitSyncAction(ctx.workspaceScope, input);
			}),
		checkoutGitBranch: workspaceProcedure
			.input(runtimeGitCheckoutRequestSchema)
			.output(runtimeGitCheckoutResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.checkoutGitBranch(ctx.workspaceScope, input);
			}),
		discardGitChanges: workspaceProcedure
			.input(optionalTaskWorkspaceInfoRequestSchema)
			.output(runtimeGitDiscardResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.discardGitChanges(ctx.workspaceScope, input ?? null);
			}),
		syncBaseBranch: workspaceProcedure
			.input(runtimeBaseBranchSyncRequestSchema)
			.output(runtimeBaseBranchSyncResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.syncBaseBranch(ctx.workspaceScope, input);
			}),
		// The ladder a land runs for its own project, for a checkout that drifted with no land behind
		// it. It decides (fast-forward, memory settle, memory-only rebase) and reports; the browser
		// only asks and renders the outcome.
		autosyncBaseBranch: workspaceProcedure
			.input(runtimeBaseBranchSyncRequestSchema)
			.output(runtimeBaseBranchSyncResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.autosyncBaseBranch(ctx.workspaceScope, input);
			}),
		landTask: workspaceProcedure
			.input(runtimeTaskLandRequestSchema)
			.output(runtimeTaskLandResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.landTask(ctx.workspaceScope, input);
			}),
		// Read-only: a land can outlive its caller, so the outcome has to be readable without
		// starting another land.
		getTaskLandStatus: workspaceProcedure
			.input(runtimeTaskLandStatusRequestSchema)
			.output(runtimeTaskLandStatusResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.workspaceApi.getTaskLandStatus(ctx.workspaceScope, input);
			}),
		// Explicit user action only: this is the one path allowed to move local commits.
		reconcileBaseBranch: workspaceProcedure
			.input(runtimeBaseBranchReconcileRequestSchema)
			.output(runtimeBaseBranchSyncResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.reconcileBaseBranch(ctx.workspaceScope, input);
			}),
		prepareBranchReconcileWorktree: workspaceProcedure
			.input(runtimeBaseBranchReconcileRequestSchema)
			.output(runtimeBranchReconcileWorktreePrepareResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.prepareBranchReconcileWorktree(ctx.workspaceScope, input);
			}),
		landBranchReconcileWorktree: workspaceProcedure
			.input(runtimeBranchReconcileWorktreeLandRequestSchema)
			.output(runtimeBranchReconcileWorktreeLandResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.landBranchReconcileWorktree(ctx.workspaceScope, input);
			}),
		abortBranchReconcileWorktree: workspaceProcedure
			.input(runtimeBranchReconcileWorktreeAbortRequestSchema)
			.output(runtimeBranchReconcileWorktreeAbortResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.abortBranchReconcileWorktree(ctx.workspaceScope, input);
			}),
		getChanges: workspaceProcedure
			.input(runtimeWorkspaceChangesRequestSchema)
			.output(runtimeWorkspaceChangesResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.workspaceApi.loadChanges(ctx.workspaceScope, input);
			}),
		ensureWorktree: workspaceProcedure
			.input(runtimeWorktreeEnsureRequestSchema)
			.output(runtimeWorktreeEnsureResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.ensureWorktree(ctx.workspaceScope, input);
			}),
		deleteWorktree: workspaceProcedure
			.input(runtimeWorktreeDeleteRequestSchema)
			.output(runtimeWorktreeDeleteResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.deleteWorktree(ctx.workspaceScope, input);
			}),
		getTaskContext: workspaceProcedure
			.input(runtimeTaskWorkspaceInfoRequestSchema)
			.output(runtimeTaskWorkspaceInfoResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.workspaceApi.loadTaskContext(ctx.workspaceScope, input);
			}),
		searchFiles: workspaceProcedure
			.input(runtimeWorkspaceFileSearchRequestSchema)
			.output(runtimeWorkspaceFileSearchResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.workspaceApi.searchFiles(ctx.workspaceScope, input);
			}),
		getState: workspaceProcedure.output(runtimeWorkspaceStateResponseSchema).query(async ({ ctx }) => {
			return await ctx.workspaceApi.loadState(ctx.workspaceScope);
		}),
		notifyStateUpdated: workspaceProcedure
			.output(runtimeWorkspaceStateNotifyResponseSchema)
			.mutation(async ({ ctx }) => {
				return await ctx.workspaceApi.notifyStateUpdated(ctx.workspaceScope);
			}),
		saveState: workspaceProcedure
			.input(runtimeWorkspaceStateSaveRequestSchema)
			.output(runtimeWorkspaceStateResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.saveState(ctx.workspaceScope, input);
			}),
		getWorkspaceChanges: workspaceProcedure.output(runtimeWorkspaceChangesResponseSchema).query(async ({ ctx }) => {
			return await ctx.workspaceApi.loadWorkspaceChanges(ctx.workspaceScope);
		}),
		getGitLog: workspaceProcedure
			.input(runtimeGitLogRequestSchema)
			.output(runtimeGitLogResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.workspaceApi.loadGitLog(ctx.workspaceScope, input);
			}),
		getGitRefs: workspaceProcedure
			.input(optionalTaskWorkspaceInfoRequestSchema)
			.output(runtimeGitRefsResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.workspaceApi.loadGitRefs(ctx.workspaceScope, input ?? null);
			}),
		getCommitDiff: workspaceProcedure
			.input(runtimeGitCommitDiffRequestSchema)
			.output(runtimeGitCommitDiffResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.workspaceApi.loadCommitDiff(ctx.workspaceScope, input);
			}),
		getLinkedProjects: workspaceProcedure.output(runtimeLinkedProjectsResponseSchema).query(async ({ ctx }) => {
			return await ctx.workspaceApi.loadLinkedProjects(ctx.workspaceScope);
		}),
		saveLinkedProjects: workspaceProcedure
			.input(runtimeLinkedProjectsSaveRequestSchema)
			.output(runtimeLinkedProjectsResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.saveLinkedProjects(ctx.workspaceScope, input);
			}),
		getLinkedCheckouts: workspaceProcedure
			.input(runtimeLinkedCheckoutTaskRequestSchema)
			.output(runtimeLinkedCheckoutsResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.workspaceApi.loadLinkedCheckouts(ctx.workspaceScope, input);
			}),
		setLinkedCheckoutEnabled: workspaceProcedure
			.input(runtimeLinkedCheckoutToggleRequestSchema)
			.output(runtimeLinkedCheckoutsResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.setLinkedCheckoutEnabled(ctx.workspaceScope, input);
			}),
		publishLinkedCheckouts: workspaceProcedure
			.input(runtimeLinkedCheckoutPublishRequestSchema)
			.output(runtimeLinkedCheckoutPublishResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.workspaceApi.publishLinkedCheckouts(ctx.workspaceScope, input);
			}),
	}),
	// Live position of handed-off tasks, shown by the `task_handoff` widget in the origin's
	// transcript. Deliberately not workspace-scoped: the target lives in another project, which is
	// exactly why the runtime has to push it instead of the browser fetching it.
	handoff: t.router({
		watchTasks: t.procedure
			.input(runtimeHandoffWatchRequestSchema)
			.output(runtimeHandoffTaskStatusResponseSchema)
			.mutation(async ({ input }) => {
				return { tasks: await watchHandoffTargets(input.originTaskId) };
			}),
		getTaskStatuses: t.procedure
			.input(runtimeHandoffTaskStatusRequestSchema)
			.output(runtimeHandoffTaskStatusResponseSchema)
			.query(async ({ input }) => {
				return { tasks: await readHandoffTaskStatuses(input.originTaskId) };
			}),
	}),
	projects: t.router({
		list: t.procedure.output(runtimeProjectsResponseSchema).query(async ({ ctx }) => {
			return await ctx.projectsApi.listProjects(ctx.requestedWorkspaceId);
		}),
		// Machine-wide settings for `kanban project create`, so deliberately not workspace-scoped.
		getSettings: t.procedure.output(runtimeNewProjectSettingsSchema).query(async ({ ctx }) => {
			return await ctx.projectsApi.getNewProjectSettings();
		}),
		saveSettings: t.procedure
			.input(runtimeNewProjectSettingsSaveRequestSchema)
			.output(runtimeNewProjectSettingsSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.projectsApi.saveNewProjectSettings(input);
			}),
		add: t.procedure
			.input(runtimeProjectAddRequestSchema)
			.output(runtimeProjectAddResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.projectsApi.addProject(ctx.requestedWorkspaceId, input);
			}),
		remove: t.procedure
			.input(runtimeProjectRemoveRequestSchema)
			.output(runtimeProjectRemoveResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.projectsApi.removeProject(ctx.requestedWorkspaceId, input);
			}),
		pickDirectory: t.procedure.output(runtimeProjectDirectoryPickerResponseSchema).mutation(async ({ ctx }) => {
			return await ctx.projectsApi.pickProjectDirectory(ctx.requestedWorkspaceId);
		}),
		listDirectoryContents: t.procedure
			.input(runtimeDirectoryListRequestSchema)
			.output(runtimeDirectoryListResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.projectsApi.listDirectoryContents(ctx.requestedWorkspaceId, input);
			}),
	}),
	hooks: t.router({
		ingest: t.procedure
			.input(runtimeHookIngestRequestSchema)
			.output(runtimeHookIngestResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.hooksApi.ingest(input);
			}),
	}),
	// Task time tracking. The clock is runtime-owned (agent time on the summary, focused user time
	// from the client heartbeat); finalizing is an explicit user action that dispatches one turn.
	timeTracking: t.router({
		get: workspaceProcedure
			.input(runtimeTaskTimeGetRequestSchema)
			.output(runtimeTaskTimeResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.timeTrackingApi.getTaskTime(ctx.workspaceScope, input.taskId);
			}),
		recordView: workspaceProcedure
			.input(runtimeTaskTimeViewRequestSchema)
			.output(runtimeTaskTimeViewResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.timeTrackingApi.recordTaskView(ctx.workspaceScope, input);
			}),
		recordBeforeTaskTime: workspaceProcedure
			.input(runtimeTaskTimeBeforeTaskRequestSchema)
			.output(runtimeTaskTimeViewResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.timeTrackingApi.recordBeforeTaskTime(ctx.workspaceScope, input);
			}),
		finalize: workspaceProcedure
			.input(runtimeTaskTimeFinalizeRequestSchema)
			.output(runtimeTaskTimeFinalizeResponseSchema)
			.mutation(async ({ ctx, input }) => {
				const prepared = await ctx.timeTrackingApi.prepareFinalize(ctx.workspaceScope, input);
				if (!prepared.prompt) {
					return { ok: false, dispatched: false, reason: prepared.reason ?? "disabled" };
				}
				// A real turn on the task's own session: the agent writes the report through the
				// `time_tracking_report` tool, so Kanban owns the record and the settlement.
				const sent = await ctx.runtimeApi.sendTaskChatMessage(ctx.workspaceScope, {
					taskId: input.taskId,
					text: prepared.prompt,
				});
				if (!sent.ok) {
					return {
						ok: false,
						dispatched: false,
						reason: "send_failed",
						...(sent.error ? { error: sent.error } : {}),
					};
				}
				return { ok: true, dispatched: true, reason: null };
			}),
		// Settings are machine-wide (one file for this install), like the memory prompts.
		getSettings: t.procedure.output(runtimeTimeTrackingSettingsSchema).query(async ({ ctx }) => {
			return await ctx.timeTrackingApi.getSettings();
		}),
		saveSettings: t.procedure
			.input(runtimeTimeTrackingSettingsSaveRequestSchema)
			.output(runtimeTimeTrackingSettingsSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.timeTrackingApi.saveSettings(input);
			}),
	}),
	// Where a finalized time report goes. Machine-wide connection (one Zoho account per install) and a
	// per-project mapping; publishing writes into that account's timesheet, so it is always explicit.
	zohoSprints: t.router({
		getConnection: t.procedure.output(zohoSprintsConnectionSchema).query(async ({ ctx }) => {
			return await ctx.zohoSprintsApi.getConnection();
		}),
		saveConnection: t.procedure
			.input(zohoSprintsConnectionSaveRequestSchema)
			.output(zohoSprintsConnectionSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.zohoSprintsApi.saveConnection(input);
			}),
		getAuthorizeUrl: t.procedure.output(zohoSprintsAuthorizeUrlSchema).query(async ({ ctx }) => {
			return await ctx.zohoSprintsApi.getAuthorizeUrl();
		}),
		connect: t.procedure
			.input(zohoSprintsConnectRequestSchema)
			.output(zohoSprintsConnectResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.zohoSprintsApi.connect(input);
			}),
		// Every refusal is an outcome (`no_mapping`, `rate_limited`, …) rather than a thrown error, so
		// the dialog can say what to fix instead of showing a red box.
		publish: workspaceProcedure
			.input(runtimeZohoPublishRequestSchema)
			.output(runtimeZohoPublishResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.zohoSprintsApi.publish(ctx.workspaceScope, input);
			}),
		listTeams: t.procedure.output(zohoOptionListSchema).query(async ({ ctx }) => {
			return await ctx.zohoSprintsCatalogApi.listTeams();
		}),
		listProjects: t.procedure.output(zohoOptionListSchema).query(async ({ ctx }) => {
			return await ctx.zohoSprintsCatalogApi.listProjects();
		}),
		listUsers: workspaceProcedure.output(zohoOptionListSchema).query(async ({ ctx }) => {
			return await ctx.zohoSprintsCatalogApi.listUsers(ctx.workspaceScope);
		}),
		listSprints: workspaceProcedure.output(zohoOptionListSchema).query(async ({ ctx }) => {
			return await ctx.zohoSprintsCatalogApi.listSprints(ctx.workspaceScope);
		}),
		listItems: workspaceProcedure
			.input(zohoOptionListRequestSchema)
			.output(zohoOptionListSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.zohoSprintsCatalogApi.listItems(ctx.workspaceScope, input);
			}),
		getMapping: workspaceProcedure
			.input(z.object({ taskId: z.string().min(1).nullable() }))
			.output(zohoSprintsMappingSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.zohoSprintsCatalogApi.getMapping(ctx.workspaceScope, input.taskId);
			}),
		saveProjectMapping: workspaceProcedure
			.input(zohoSprintsProjectMappingRequestSchema)
			.output(zohoSprintsMappingSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.zohoSprintsCatalogApi.saveProjectMapping(ctx.workspaceScope, input);
			}),
		saveTaskItem: workspaceProcedure
			.input(zohoSprintsTaskItemRequestSchema)
			.output(zohoSprintsMappingSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.zohoSprintsCatalogApi.saveTaskItem(ctx.workspaceScope, input);
			}),
	}),
	// Machine-wide spend and throughput from the usage ledger. Not workspace-scoped, like the
	// time-tracking settings: "what did I spend today" spans every project by design.
	usage: t.router({
		getOverview: t.procedure
			.input(runtimeUsageOverviewRequestSchema)
			.output(runtimeUsageOverviewResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.usageApi.getOverview(input);
			}),
	}),
	// Where credentials live, machine-wide. No procedure here returns a secret value; `test` answers
	// whether one resolves now, and `listOptions` offers provider names to bind to.
	secrets: t.router({
		getSettings: t.procedure.output(runtimeSecretsSettingsSchema).query(async ({ ctx }) => {
			return await ctx.secretsApi.getSettings();
		}),
		saveSettings: t.procedure
			.input(runtimeSecretsSaveRequestSchema)
			.output(runtimeSecretsSettingsSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.secretsApi.saveSettings(input);
			}),
		test: t.procedure
			.input(runtimeSecretTestRequestSchema)
			.output(runtimeSecretTestResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.secretsApi.test(input);
			}),
		listOptions: t.procedure
			.input(z.object({ provider: runtimeSecretProviderIdSchema }))
			.output(runtimeSecretOptionsResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.secretsApi.listOptions(input.provider);
			}),
		getTaskGrants: t.procedure
			.input(z.object({ taskId: z.string().min(1) }))
			.output(runtimeTaskSecretGrantsSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.secretsApi.getTaskGrants(input.taskId);
			}),
		saveTaskGrants: t.procedure
			.input(runtimeTaskSecretGrantsSaveRequestSchema)
			.output(runtimeTaskSecretGrantsSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.secretsApi.saveTaskGrants(input);
			}),
	}),
	memory: t.router({
		get: workspaceProcedure.output(runtimeProjectMemoryResponseSchema).query(async ({ ctx }) => {
			return await ctx.memoryApi.getProjectMemory(ctx.workspaceScope);
		}),
		save: workspaceProcedure
			.input(runtimeProjectMemorySaveRequestSchema)
			.output(runtimeProjectMemoryResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.memoryApi.saveProjectMemory(ctx.workspaceScope, input);
			}),
		append: workspaceProcedure
			.input(runtimeProjectMemoryAppendRequestSchema)
			.output(runtimeProjectMemoryResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.memoryApi.appendProjectMemory(ctx.workspaceScope, input.text);
			}),
		saveSettings: workspaceProcedure
			.input(runtimeProjectMemorySettingsSaveRequestSchema)
			.output(runtimeProjectMemoryResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.memoryApi.saveProjectMemorySettings(ctx.workspaceScope, input);
			}),
		// Memory prompts are global defaults shared by every project, so they are
		// deliberately not workspace-scoped like the rest of this router.
		getPrompts: t.procedure.output(runtimeProjectMemoryPromptsSchema).query(async ({ ctx }) => {
			return await ctx.memoryApi.getProjectMemoryPrompts();
		}),
		savePrompts: t.procedure
			.input(runtimeProjectMemoryPromptsSaveRequestSchema)
			.output(runtimeProjectMemoryPromptsSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.memoryApi.saveProjectMemoryPrompts(input);
			}),
		consolidate: workspaceProcedure.output(runtimeProjectMemoryJobResponseSchema).mutation(async ({ ctx }) => {
			return await ctx.memoryApi.consolidateProjectMemory(ctx.workspaceScope);
		}),
		compact: workspaceProcedure.output(runtimeProjectMemoryJobResponseSchema).mutation(async ({ ctx }) => {
			return await ctx.memoryApi.compactProjectMemory(ctx.workspaceScope);
		}),
		// Global memory describes this machine, so like the memory prompts it is
		// deliberately not workspace-scoped: every project edits the same file.
		global: t.router({
			get: t.procedure.output(runtimeGlobalMemoryResponseSchema).query(async ({ ctx }) => {
				return await ctx.memoryApi.getGlobalMemory();
			}),
			save: t.procedure
				.input(runtimeGlobalMemorySaveRequestSchema)
				.output(runtimeGlobalMemoryResponseSchema)
				.mutation(async ({ ctx, input }) => {
					return await ctx.memoryApi.saveGlobalMemory(input);
				}),
			append: t.procedure
				.input(runtimeGlobalMemoryAppendRequestSchema)
				.output(runtimeGlobalMemoryResponseSchema)
				.mutation(async ({ ctx, input }) => {
					return await ctx.memoryApi.appendGlobalMemory(input.text);
				}),
			saveSettings: t.procedure
				.input(runtimeGlobalMemorySettingsSaveRequestSchema)
				.output(runtimeGlobalMemoryResponseSchema)
				.mutation(async ({ ctx, input }) => {
					return await ctx.memoryApi.saveGlobalMemorySettings(input);
				}),
			setShorthand: t.procedure
				.input(runtimeGlobalShorthandSaveRequestSchema)
				.output(runtimeGlobalShorthandSaveResultSchema)
				.mutation(async ({ ctx, input }) => {
					return await ctx.memoryApi.setGlobalShorthand(input);
				}),
			removeShorthand: t.procedure
				.input(runtimeGlobalShorthandRemoveRequestSchema)
				.output(runtimeGlobalMemoryResponseSchema)
				.mutation(async ({ ctx, input }) => {
					return await ctx.memoryApi.removeGlobalShorthand(input.shorthand);
				}),
			consolidate: t.procedure.output(runtimeGlobalMemoryJobResponseSchema).mutation(async ({ ctx }) => {
				return await ctx.memoryApi.consolidateGlobalMemory();
			}),
			compact: t.procedure.output(runtimeGlobalMemoryJobResponseSchema).mutation(async ({ ctx }) => {
				return await ctx.memoryApi.compactGlobalMemory();
			}),
			// A proposal only. Writing it into a committed file is a separate click.
			distill: workspaceProcedure.output(runtimeGlobalDistillResponseSchema).mutation(async ({ ctx }) => {
				return await ctx.memoryApi.distillGlobalMemory(ctx.workspaceScope);
			}),
			appendRules: workspaceProcedure
				.input(runtimeClineRulesAppendRequestSchema)
				.output(runtimeClineRulesAppendResponseSchema)
				.mutation(async ({ ctx, input }) => {
					return await ctx.memoryApi.appendRulesToClineRules(ctx.workspaceScope, input.rules);
				}),
		}),
		archive: t.router({
			stats: workspaceProcedure.output(runtimeArchiveWorkspaceStatsSchema).query(async ({ ctx }) => {
				return await ctx.memoryApi.getArchiveStats(ctx.workspaceScope);
			}),
			getPolicy: t.procedure.output(runtimeArchivePolicySchema).query(async ({ ctx }) => {
				return await ctx.memoryApi.getArchivePolicy();
			}),
			savePolicy: t.procedure
				.input(runtimeArchivePolicySaveRequestSchema)
				.output(runtimeArchivePolicySchema)
				.mutation(async ({ ctx, input }) => {
					return await ctx.memoryApi.saveArchivePolicy(input);
				}),
			prune: workspaceProcedure
				.input(runtimeArchivePruneRequestSchema)
				.output(runtimeArchivePruneResponseSchema)
				.mutation(async ({ ctx, input }) => {
					return await ctx.memoryApi.pruneArchive(ctx.workspaceScope, input);
				}),
			compact: workspaceProcedure
				.input(runtimeArchivePruneRequestSchema)
				.output(runtimeArchiveCompactResponseSchema)
				.mutation(async ({ ctx, input }) => {
					return await ctx.memoryApi.compactArchive(ctx.workspaceScope, input);
				}),
		}),
	}),
	// Skills are files the agent runtime discovers, so every mutation returns the refreshed
	// list: the picker and the manager dialog render the same projection.
	skills: t.router({
		list: workspaceProcedure.output(runtimeSkillsResponseSchema).query(async ({ ctx }) => {
			return await ctx.skillApi.listSkills(ctx.workspaceScope);
		}),
		get: workspaceProcedure
			.input(runtimeSkillLookupRequestSchema)
			.output(runtimeSkillResponseSchema)
			.query(async ({ ctx, input }) => {
				return await ctx.skillApi.getSkill(ctx.workspaceScope, input.slug);
			}),
		save: workspaceProcedure
			.input(runtimeSkillSaveRequestSchema)
			.output(runtimeSkillSaveResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.skillApi.saveSkill(ctx.workspaceScope, input);
			}),
		remove: workspaceProcedure
			.input(runtimeSkillLookupRequestSchema)
			.output(runtimeSkillRemoveResponseSchema)
			.mutation(async ({ ctx, input }) => {
				return await ctx.skillApi.removeSkill(ctx.workspaceScope, input.slug);
			}),
	}),
});

export type RuntimeAppRouter = typeof runtimeAppRouter;
export type RuntimeAppRouterInputs = inferRouterInputs<RuntimeAppRouter>;
export type RuntimeAppRouterOutputs = inferRouterOutputs<RuntimeAppRouter>;
