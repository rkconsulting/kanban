// Layout component for the native Cline chat panel.
// Rendering lives here, while session state and action wiring come from the
// controller hook so multiple surfaces can share the same behavior.

import { AlertTriangle } from "lucide-react";
import React, {
	type ReactElement,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
} from "react";

import type { TaskKnowledgePromptTemplates } from "@/agent-actions/task-knowledge-prompts";
import { ClineAgentActivityIndicator } from "@/components/detail-panels/cline-agent-activity-indicator";
import { ClineChatComposer } from "@/components/detail-panels/cline-chat-composer";
import { ClineChatErrorRow } from "@/components/detail-panels/cline-chat-error-row";
import { ClineChatForkDialog } from "@/components/detail-panels/cline-chat-fork-dialog";
import { ClineChatMessageList } from "@/components/detail-panels/cline-chat-message-list";
import { ClineChatProngSwitcher } from "@/components/detail-panels/cline-chat-prong-switcher";
import { ClineChatPruneDialog } from "@/components/detail-panels/cline-chat-prune-dialog";
import {
	buildClineAgentModelPickerOptions,
	buildClineSelectedModelButtonText,
	getClineReasoningEnabledModelIds,
} from "@/components/detail-panels/cline-model-picker-options";
import { TaskActionRow } from "@/components/detail-panels/task-action-row";
import { TurnGuardPendingRow } from "@/components/detail-panels/turn-guard-pending-row";
import { Link } from "@/components/ui/link";
import { useClineChatPanelController } from "@/hooks/use-cline-chat-panel-controller";
import type { ClineChatActionResult, ForkClineChatMessageOptions } from "@/hooks/use-cline-chat-runtime-actions";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";
import { useQueuedTurn } from "@/hooks/use-queued-turn";
import { useRuntimeSettingsClineController } from "@/hooks/use-runtime-settings-cline-controller";
import { useTurnGuardConfirm } from "@/hooks/use-turn-guard-confirm";
import type {
	RuntimeClineReasoningEffort,
	RuntimeConfigResponse,
	RuntimeTaskClineSettings,
	RuntimeTaskSessionMode,
	RuntimeTaskSessionSummary,
} from "@/runtime/types";
import type { TaskImage } from "@/types";

const CLINE_BUY_CREDITS_URL = "https://app.cline.bot/";

const ClineCreditLimitNotice = React.memo(function ClineCreditLimitNotice() {
	return (
		<div className="mx-1 flex items-start gap-2 rounded-md border border-status-orange/40 bg-status-orange/10 px-3 py-2 text-xs text-status-orange">
			<AlertTriangle size={14} className="mt-0.5 shrink-0" />
			<p className="m-0 min-w-0">
				Out of Cline credits.{" "}
				<Link href={CLINE_BUY_CREDITS_URL} external>
					Buy more credits
				</Link>{" "}
				to continue.
			</p>
		</div>
	);
});

export interface ClineAgentChatPanelHandle {
	appendToDraft: (text: string) => void;
	sendText: (text: string) => Promise<boolean>;
}

export interface ClineAgentChatPanelProps {
	taskId: string;
	summary: RuntimeTaskSessionSummary | null;
	/** Main repo root, used by the action row to build knowledge prompts. */
	projectRepoPath?: string | null;
	/** Editable action prompt templates from the runtime config. */
	actionPromptTemplates?: TaskKnowledgePromptTemplates | null;
	defaultMode?: RuntimeTaskSessionMode;
	composerPlaceholder?: string;
	showComposerModeToggle?: boolean;
	workspaceId?: string | null;
	runtimeConfig?: RuntimeConfigResponse | null;
	taskClineSettings?: RuntimeTaskClineSettings;
	taskHasExplicitClineSettings?: boolean;
	onClineSettingsSaved?: () => void;
	onTaskClineSettingsChanged?: (settings: {
		providerId: string;
		modelId: string;
		reasoningEffort: RuntimeClineReasoningEffort | "";
	}) => void;
	onSendMessage?: (
		taskId: string,
		text: string,
		options?: { mode?: RuntimeTaskSessionMode; images?: TaskImage[] },
	) => Promise<ClineChatActionResult>;
	onCancelTurn?: (taskId: string) => Promise<{ ok: boolean; message?: string }>;
	onLoadMessages?: (taskId: string) => Promise<ClineChatMessage[] | null>;
	incomingMessages?: ClineChatMessage[] | null;
	incomingMessage?: ClineChatMessage | null;
	/** Fork the conversation at one of its user turns, keeping the branch it came from. */
	onForkMessage?: (taskId: string, options: ForkClineChatMessageOptions) => Promise<ClineChatActionResult>;
	/** Remove that turn and its tail. The panel confirms before calling this. */
	onPruneMessage?: (taskId: string, messageId: string) => Promise<ClineChatActionResult>;
	onSwitchProng?: (taskId: string, prongId: string) => Promise<ClineChatActionResult>;
	onCommit?: () => void;
	onOpenPr?: () => void;
	/** Land the task's work on its own new feature branch instead of the base ref. */
	onOpenFeatureBranch?: () => void;
	isCommitLoading?: boolean;
	isOpenPrLoading?: boolean;
	isFeatureBranchLoading?: boolean;
	onMoveToTrash?: () => void;
	isMoveToTrashLoading?: boolean;
	onCancelAutomaticAction?: () => void;
	cancelAutomaticActionLabel?: string | null;
	/** Renders the shared action row; the row itself decides which buttons are usable. */
	showActionRow?: boolean;
}

export const ClineAgentChatPanel = React.forwardRef<ClineAgentChatPanelHandle, ClineAgentChatPanelProps>(
	function ClineAgentChatPanel(
		{
			taskId,
			summary,
			projectRepoPath = null,
			actionPromptTemplates = null,
			defaultMode = "act",
			composerPlaceholder = "Ask Cline to add, edit, start, or link tasks",
			showComposerModeToggle = true,
			workspaceId = null,
			runtimeConfig = null,
			taskClineSettings,
			taskHasExplicitClineSettings = false,
			onClineSettingsSaved,
			onTaskClineSettingsChanged,
			onSendMessage,
			onCancelTurn,
			onLoadMessages,
			incomingMessages,
			incomingMessage,
			onForkMessage,
			onPruneMessage,
			onSwitchProng,
			onCommit,
			onOpenPr,
			onOpenFeatureBranch,
			isCommitLoading = false,
			isOpenPrLoading = false,
			isFeatureBranchLoading = false,
			onMoveToTrash,
			isMoveToTrashLoading = false,
			onCancelAutomaticAction,
			cancelAutomaticActionLabel,
			showActionRow = false,
		},
		ref,
	): ReactElement {
		const {
			draft,
			setDraft,
			messages,
			error,
			isSending,
			canSend,
			canCancel,
			continuePrompt,
			isLoadingTranscript,
			showActionRow: shouldShowActionRow,
			agentActivity,
			showCancelAutomaticAction,
			messageActions,
			handleSendText,
			handleSendDraft,
			handleCancelTurn,
		} = useClineChatPanelController({
			taskId,
			// The project scopes the transcript cache: its entries are dropped when the project changes.
			projectId: workspaceId,
			draftScope: `${workspaceId ?? "global"}:${taskId}`,
			summary,
			onSendMessage,
			onCancelTurn,
			onLoadMessages,
			incomingMessages,
			incomingMessage,
			onForkMessage,
			onPruneMessage,
			onSwitchProng,
			onCommit,
			onOpenPr,
			onMoveToTrash,
			onCancelAutomaticAction,
			cancelAutomaticActionLabel,
			showActionRow,
		});
		// TODO: Persist per-task mode immediately when toggled so page refresh restores unsent mode changes.
		const modeByTaskIdRef = useRef<Map<string, RuntimeTaskSessionMode>>(new Map());
		const [composerError, setComposerError] = useState<string | null>(null);
		const [isSavingModel, setIsSavingModel] = useState(false);
		// The guard question for this card is answered here as well as in the app-level dialog, so the
		// answer never depends on the dialog still being open.
		const turnGuardConfirm = useTurnGuardConfirm(workspaceId);
		const isCreditLimitNoticeVisible = summary?.latestHookActivity?.notificationType === "credit_limit";
		// The footer band exists only when it has something to say, and owns no vertical padding:
		// the composer block below supplies the gap, so a line and a composer are never double-padded.
		const activityLine =
			agentActivity && !isLoadingTranscript ? <ClineAgentActivityIndicator status={agentActivity} /> : null;
		const creditLimitNotice = isCreditLimitNoticeVisible ? <ClineCreditLimitNotice /> : null;
		const panelFooter =
			activityLine || creditLimitNotice ? (
				<>
					{activityLine}
					{creditLimitNotice}
				</>
			) : null;
		const [mode, setMode] = useState<RuntimeTaskSessionMode>(() => {
			const persistedMode = modeByTaskIdRef.current.get(taskId);
			return persistedMode ?? summary?.mode ?? defaultMode;
		});
		const [draftImages, setDraftImages] = useState<TaskImage[]>([]);
		// "Queue": the runtime auto-sends this composer when the turn ends, whichever project or
		// card the browser is showing. It never freezes the composer, so every edit keeps being
		// pushed to the runtime's copy while armed.
		const { isQueued, canQueue, toggleQueuedTurn, disarmQueuedTurn } = useQueuedTurn({
			workspaceId,
			taskId,
			summary,
			draft,
			mode,
			images: draftImages,
			canArm: summary?.state === "running",
		});
		const clineSettings = useRuntimeSettingsClineController({
			open: true,
			workspaceId,
			selectedAgentId: "cline",
			config: runtimeConfig,
			taskClineSettings,
		});

		const modelPickerOptions = useMemo(
			() => buildClineAgentModelPickerOptions(clineSettings.providerId, clineSettings.providerModels),
			[clineSettings.providerId, clineSettings.providerModels],
		);
		const modelOptions = modelPickerOptions.options;

		const selectedModel = useMemo(
			() => clineSettings.providerModels.find((model) => model.id === clineSettings.modelId) ?? null,
			[clineSettings.modelId, clineSettings.providerModels],
		);
		const reasoningEnabledModelIds = useMemo(
			() => getClineReasoningEnabledModelIds(clineSettings.providerModels),
			[clineSettings.providerModels],
		);

		const selectedModelButtonText = useMemo(
			() =>
				buildClineSelectedModelButtonText({
					modelOptions,
					selectedModelId: clineSettings.modelId,
					reasoningEffort: clineSettings.reasoningEffort,
					showReasoningEffort: clineSettings.selectedModelSupportsReasoningEffort,
					isModelLoading: clineSettings.isLoadingProviderModels,
					isModelSaving: isSavingModel,
				}),
			[
				clineSettings.isLoadingProviderModels,
				clineSettings.modelId,
				clineSettings.reasoningEffort,
				clineSettings.selectedModelSupportsReasoningEffort,
				isSavingModel,
				modelOptions,
			],
		);

		// Mirrors the composer's send/pause button: while the agent owns the turn the composer
		// shows Pause instead of Send, so prompt actions stay greyed out until it is paused.
		const isAgentTurnInProgress = summary?.state === "running";
		const promptActionsDisabled = isAgentTurnInProgress || isSavingModel;

		// A pending turn guard replaces the red error row: a refused send used to leave the same
		// sentence there with no button on it, and the row above the composer states it once and
		// offers the confirmation. The transport error comes back as soon as the guard is answered.
		const pendingGuard = summary?.pendingGuard ?? null;
		const panelError = composerError ?? (pendingGuard ? null : error);
		const attachmentWarningMessage =
			draftImages.length > 0 && selectedModel?.supportsVision === false
				? "The selected Cline model may not accept image input. Choose a vision-capable model to use these images."
				: null;

		useEffect(() => {
			setComposerError(null);
		}, [taskId]);

		useEffect(() => {
			const persistedMode = modeByTaskIdRef.current.get(taskId);
			const nextMode = persistedMode ?? summary?.mode ?? defaultMode;
			modeByTaskIdRef.current.set(taskId, nextMode);
			setMode(nextMode);
			setDraftImages([]);
		}, [defaultMode, summary?.mode, taskId]);

		const handleModeChange = useCallback(
			(nextMode: RuntimeTaskSessionMode) => {
				modeByTaskIdRef.current.set(taskId, nextMode);
				setMode(nextMode);
			},
			[taskId],
		);

		type PersistClineModelSettingsOverrides = {
			modelId?: string;
			reasoningEffort?: RuntimeClineReasoningEffort | "";
		};

		const persistClineModelSettings = useCallback(
			async (overrides?: PersistClineModelSettingsOverrides): Promise<boolean> => {
				if (!workspaceId) {
					setComposerError("Select a workspace before choosing a Cline model.");
					return false;
				}
				if (clineSettings.providerId.trim().length === 0) {
					setComposerError("Choose a Cline provider in Settings before selecting a model.");
					return false;
				}
				setComposerError(null);
				setIsSavingModel(true);
				try {
					const nextModelId = overrides?.modelId ?? clineSettings.modelId;
					const nextReasoningEffort =
						overrides && "reasoningEffort" in overrides
							? overrides.reasoningEffort || ""
							: clineSettings.reasoningEffort;
					if (taskHasExplicitClineSettings) {
						onTaskClineSettingsChanged?.({
							providerId: clineSettings.providerId,
							modelId: nextModelId,
							reasoningEffort: nextReasoningEffort,
						});
						return true;
					}
					const result = await clineSettings.saveProviderSettings({
						modelId: nextModelId,
						reasoningEffort: nextReasoningEffort || null,
					});
					if (!result.ok) {
						setComposerError(result.message ?? "Could not save Cline model settings.");
						return false;
					}
					onClineSettingsSaved?.();
					return true;
				} finally {
					setIsSavingModel(false);
				}
			},
			[clineSettings, onClineSettingsSaved, onTaskClineSettingsChanged, taskHasExplicitClineSettings, workspaceId],
		);

		const handleSelectModel = useCallback(
			(nextModelId: string) => {
				if (nextModelId.trim() === clineSettings.modelId.trim()) {
					return;
				}
				clineSettings.setModelId(nextModelId);
				void persistClineModelSettings({ modelId: nextModelId });
			},
			[clineSettings.modelId, clineSettings.setModelId, persistClineModelSettings],
		);

		const handleSelectReasoningEffort = useCallback(
			(nextReasoningEffort: RuntimeClineReasoningEffort | "") => {
				if (nextReasoningEffort === clineSettings.reasoningEffort) {
					return;
				}
				clineSettings.setReasoningEffort(nextReasoningEffort);
				void persistClineModelSettings({ reasoningEffort: nextReasoningEffort });
			},
			[clineSettings.reasoningEffort, clineSettings.setReasoningEffort, persistClineModelSettings],
		);

		const handleAppendToDraft = useCallback(
			(text: string) => {
				const trimmed = text.trim();
				if (trimmed.length === 0) {
					return;
				}
				if (draft.trim().length === 0) {
					setDraft(trimmed);
					return;
				}
				setDraft(`${draft.trimEnd()}\n\n${trimmed}`);
			},
			[draft, setDraft],
		);

		const persistModelSettingsThenSend = useCallback(
			async (text: string, sendMode: RuntimeTaskSessionMode): Promise<boolean> => {
				if (isSavingModel) {
					return false;
				}
				if (clineSettings.hasUnsavedChanges) {
					const saved = await persistClineModelSettings();
					if (!saved) {
						return false;
					}
				}
				return await handleSendText(text, sendMode);
			},
			[clineSettings.hasUnsavedChanges, handleSendText, isSavingModel, persistClineModelSettings],
		);

		const handleSendComposerText = useCallback(
			async (text: string): Promise<boolean> => await persistModelSettingsThenSend(text, mode),
			[mode, persistModelSettingsThenSend],
		);

		// Continue is the same send path as a typed message: persist a pending model change first,
		// then run the canned prompt in the composer's current mode. The transcript records it as a
		// normal user turn — unlike an auto-continue nudge, which is Kanban talking and lands as a
		// system note.
		const handleContinueTurn = useCallback((): void => {
			if (continuePrompt) {
				// Sending the composer's message by any route consumes the arm.
				disarmQueuedTurn();
				void handleSendComposerText(continuePrompt);
			}
		}, [continuePrompt, disarmQueuedTurn, handleSendComposerText]);

		// Action-row prompts always act: writing memory or rules must not inherit a plan-mode composer.
		const handleSendActionPrompt = useCallback(
			async (prompt: string): Promise<boolean> => {
				disarmQueuedTurn();
				return await persistModelSettingsThenSend(prompt, "act");
			},
			[disarmQueuedTurn, persistModelSettingsThenSend],
		);
		// Without a chat transport the prompt buttons stay visible but disabled.
		const sendActionPrompt = onSendMessage ? handleSendActionPrompt : undefined;

		useImperativeHandle(
			ref,
			() => ({
				appendToDraft: handleAppendToDraft,
				sendText: handleSendComposerText,
			}),
			[handleAppendToDraft, handleSendComposerText],
		);

		const handleComposerSend = useCallback(async () => {
			if (isSavingModel) {
				return;
			}
			// Sending now is the arm's whole purpose served early: the arm is consumed either way.
			disarmQueuedTurn();
			if (clineSettings.hasUnsavedChanges) {
				const saved = await persistClineModelSettings();
				if (!saved) {
					return;
				}
			}
			// The attachments travel with the turn, which is already in the transcript: leaving them in
			// the composer would show the same message twice while a cold thread starts.
			const pendingImages = draftImages;
			setDraftImages([]);
			const sent = await handleSendDraft(mode, pendingImages);
			if (!sent) {
				// Nothing reached the runtime, so the attachments come back with the text. Newly
				// dropped ones win over the restore.
				setDraftImages((current) => (current.length > 0 ? current : pendingImages));
			}
		}, [
			clineSettings.hasUnsavedChanges,
			disarmQueuedTurn,
			draftImages,
			handleSendDraft,
			isSavingModel,
			mode,
			persistClineModelSettings,
		]);

		return (
			<div className="flex min-h-0 min-w-0 flex-1 flex-col">
				<ClineChatProngSwitcher {...messageActions.prongs} />
				<ClineChatMessageList
					messages={messages}
					loading={isLoadingTranscript}
					scrollKey={`${isLoadingTranscript}:${agentActivity?.phase ?? "none"}:${shouldShowActionRow}:${showCancelAutomaticAction}:${isCreditLimitNoticeVisible}:${messageActions.prongs.position}`}
					canFork={messageActions.canFork}
					canPrune={messageActions.canPrune}
					onRequestFork={messageActions.onRequestFork}
					onRequestPrune={messageActions.onRequestPrune}
					footer={panelFooter}
				/>
				{pendingGuard ? (
					<TurnGuardPendingRow
						pending={pendingGuard}
						isConfirming={turnGuardConfirm.confirmingTaskId === taskId}
						onConfirm={() => {
							void turnGuardConfirm.confirm(taskId);
						}}
					/>
				) : null}
				{panelError ? (
					<div className="border-t border-status-red/30 bg-status-red/10 px-2 py-2">
						<ClineChatErrorRow message={panelError} tone="error" />
					</div>
				) : null}
				<div className="px-2 pb-3 pt-2">
					<ClineChatComposer
						taskId={taskId}
						draft={draft}
						onDraftChange={setDraft}
						images={draftImages}
						onImagesChange={setDraftImages}
						placeholder={composerPlaceholder}
						mode={mode}
						onModeChange={handleModeChange}
						showModeToggle={showComposerModeToggle}
						canSend={canSend}
						canCancel={canCancel}
						canContinue={continuePrompt !== null}
						isQueued={isQueued}
						canQueue={canQueue}
						onToggleQueue={toggleQueuedTurn}
						onSend={handleComposerSend}
						onCancel={handleCancelTurn}
						onContinue={handleContinueTurn}
						modelOptions={modelOptions}
						recommendedModelIds={modelPickerOptions.recommendedModelIds}
						pinSelectedModelToTop={modelPickerOptions.shouldPinSelectedModelToTop}
						selectedModelId={clineSettings.modelId}
						selectedModelButtonText={selectedModelButtonText}
						onSelectModel={handleSelectModel}
						reasoningEnabledModelIds={reasoningEnabledModelIds}
						selectedReasoningEffort={clineSettings.reasoningEffort}
						onSelectReasoningEffort={handleSelectReasoningEffort}
						isModelLoading={clineSettings.isLoadingProviderModels}
						isModelSaving={isSavingModel}
						modelPickerDisabled={isSavingModel || clineSettings.providerId.trim().length === 0}
						isSending={isSavingModel || isSending}
						warningMessage={summary?.warningMessage ?? null}
						attachmentWarningMessage={attachmentWarningMessage}
						workspaceId={workspaceId}
						contextTokens={summary?.contextTokens ?? null}
						contextWindowTokens={summary?.contextWindowTokens ?? null}
						summary={summary ?? null}
					/>
				</div>
				{shouldShowActionRow ? (
					<TaskActionRow
						projectRepoPath={projectRepoPath}
						promptTemplates={actionPromptTemplates}
						onCommit={onCommit}
						onOpenFeatureBranch={onOpenFeatureBranch}
						onOpenPr={onOpenPr}
						isCommitLoading={isCommitLoading}
						isOpenPrLoading={isOpenPrLoading}
						isFeatureBranchLoading={isFeatureBranchLoading}
						onSendPrompt={sendActionPrompt}
						promptActionsDisabled={promptActionsDisabled}
						onMoveToTrash={onMoveToTrash}
						isMoveToTrashLoading={isMoveToTrashLoading}
						onCancelAutomaticAction={onCancelAutomaticAction}
						cancelAutomaticActionLabel={cancelAutomaticActionLabel}
					/>
				) : null}
				<ClineChatForkDialog {...messageActions.forkDialog} />
				<ClineChatPruneDialog {...messageActions.pruneDialog} />
			</div>
		);
	},
);

ClineAgentChatPanel.displayName = "ClineAgentChatPanel";
