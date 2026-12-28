// Main React composition root for the browser app.
// Keep this file focused on wiring top-level hooks and surfaces together, and
// push runtime-specific orchestration down into hooks and service modules.
import { FolderOpen } from "lucide-react";
import type { Dispatch, ReactElement, SetStateAction } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildSkillPromotionPrompt } from "@/agent-actions/skill-promotion-prompt";
import { AddProjectDialog } from "@/components/add-project-dialog";
import { notifyError, showAppToast } from "@/components/app-toaster";
import { CardDetailView } from "@/components/card-detail-view";
import { ClearTrashDialog } from "@/components/clear-trash-dialog";
import { DebugDialog } from "@/components/debug-dialog";
import { AgentTerminalPanel } from "@/components/detail-panels/agent-terminal-panel";
import { GitHistoryView } from "@/components/git-history-view";
import { KanbanBoard } from "@/components/kanban-board";
import { LinkedProjectsDialog } from "@/components/linked-projects-dialog";
import { ProjectMemoryDialog } from "@/components/project-memory-dialog";
import { ProjectNavigationPanel } from "@/components/project-navigation-panel";
import { ProjectSwitchingOverlay } from "@/components/project-switching-overlay";
import { ReconnectingBanner } from "@/components/reconnecting-banner";
import { RuntimeSettingsDialog, type RuntimeSettingsSection } from "@/components/runtime-settings-dialog";
import { SkillsDialog } from "@/components/skills-dialog";
import { StartupOnboardingDialog } from "@/components/startup-onboarding-dialog";
import { TaskCreateDialog } from "@/components/task-create-dialog";
import { TaskInlineCreateCard } from "@/components/task-inline-create-card";
import { TopBar } from "@/components/top-bar";
import { TurnGuardDialog } from "@/components/turn-guard-dialog";
import { Button } from "@/components/ui/button";
import {
	AlertDialog,
	AlertDialogAction,
	AlertDialogBody,
	AlertDialogFooter,
	AlertDialogHeader,
	AlertDialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { UpdateNotificationController } from "@/components/update-notification-controller";
import { UsageDialog } from "@/components/usage-dialog";
import { createInitialBoardData } from "@/data/board-data";
import { createIdleTaskSession } from "@/hooks/app-utils";
import { KanbanAccessBlockedFallback } from "@/hooks/kanban-access-blocked-fallback";
import { RuntimeDisconnectedFallback } from "@/hooks/runtime-disconnected-fallback";
import { useAppHotkeys } from "@/hooks/use-app-hotkeys";
import { useBoardInteractions } from "@/hooks/use-board-interactions";
import { useConnectionGrace } from "@/hooks/use-connection-grace";
import { useDebugTools } from "@/hooks/use-debug-tools";
import { useDefaultTaskBaseRef } from "@/hooks/use-default-task-base-ref";
import { useDetailTaskNavigation } from "@/hooks/use-detail-task-navigation";
import { useDocumentVisibility } from "@/hooks/use-document-visibility";
import { useFeaturebaseFeedbackWidget } from "@/hooks/use-featurebase-feedback-widget";
import { useGitActions } from "@/hooks/use-git-actions";
import { useHomeSidebarAgentPanel } from "@/hooks/use-home-sidebar-agent-panel";
import { useKanbanAccessGate } from "@/hooks/use-kanban-access-gate";
import { useOpenWorkspace } from "@/hooks/use-open-workspace";
import { usePendingGuard } from "@/hooks/use-pending-guard";
import { parseRemovedProjectPathFromStreamError, useProjectNavigation } from "@/hooks/use-project-navigation";
import { useProjectUiState } from "@/hooks/use-project-ui-state";
import { useReviewReadyNotifications } from "@/hooks/use-review-ready-notifications";
import { useShortcutActions } from "@/hooks/use-shortcut-actions";
import { useSkills } from "@/hooks/use-skills";
import { useStartupOnboarding } from "@/hooks/use-startup-onboarding";
import { useTaskBranchOptions } from "@/hooks/use-task-branch-options";
import { useTaskEditor } from "@/hooks/use-task-editor";
import { useTaskSessions } from "@/hooks/use-task-sessions";
import { useTaskStartActions } from "@/hooks/use-task-start-actions";
import { useTaskViewTracking } from "@/hooks/use-task-view-tracking";
import { useTerminalPanels } from "@/hooks/use-terminal-panels";
import { useTurnGuardConfirm } from "@/hooks/use-turn-guard-confirm";
import { useUsageOverview } from "@/hooks/use-usage-overview";
import { useWorkspaceSync } from "@/hooks/use-workspace-sync";
import { LayoutCustomizationsProvider } from "@/resize/layout-customizations";
import { ResizableBottomPane } from "@/resize/resizable-bottom-pane";
import { useProjectNavigationLayout } from "@/resize/use-project-navigation-layout";
import { getTaskAgentNavbarHint, isTaskAgentSetupSatisfied } from "@/runtime/native-agent";
import { recordBeforeTaskTime } from "@/runtime/time-tracking-query";
import type { RuntimeClineReasoningEffort, RuntimeTaskSessionSummary } from "@/runtime/types";
import { useRuntimeProjectConfig } from "@/runtime/use-runtime-project-config";
import { useTerminalConnectionReady } from "@/runtime/use-terminal-connection-ready";
import { useWorkspacePersistence } from "@/runtime/use-workspace-persistence";
import { saveWorkspaceState } from "@/runtime/workspace-state-query";
import { addTaskToColumnWithResult, applyTaskDetailClineSettingsChange, findCardSelection } from "@/state/board-state";
import { updateProjectBoard, updateProjectSessions } from "@/stores/project-state-store";
import {
	getTaskWorkspaceInfo,
	getTaskWorkspaceSnapshot,
	replaceWorkspaceMetadata,
	resetWorkspaceMetadataStore,
} from "@/stores/workspace-metadata-store";
import { useTerminalThemeColors } from "@/terminal/theme-colors";
import type { BoardData } from "@/types";
import { collectTaskAttentionItems, type TaskAttentionItem } from "@/utils/cross-project-attention";
import { countRunningTasksAcrossProjects } from "@/utils/running-task-count";

export default function App(): ReactElement {
	const terminalThemeColors = useTerminalThemeColors();
	const [isSkillsDialogOpen, setIsSkillsDialogOpen] = useState(false);
	const [isSettingsOpen, setIsSettingsOpen] = useState(false);
	const [settingsInitialSection, setSettingsInitialSection] = useState<RuntimeSettingsSection | null>(null);
	const [isProjectMemoryOpen, setIsProjectMemoryOpen] = useState(false);
	const [isProjectLinksOpen, setIsProjectLinksOpen] = useState(false);
	const [isUsageOpen, setIsUsageOpen] = useState(false);
	// Machine-wide spend and throughput: one query feeds both the top-bar pill and the dialog,
	// so the two surfaces cannot quote different numbers for "today".
	const usage = useUsageOverview(true);
	const [homeSidebarSection, setHomeSidebarSection] = useState<"projects" | "agent">("projects");
	const [isClearTrashDialogOpen, setIsClearTrashDialogOpen] = useState(false);
	const [isGitHistoryOpen, setIsGitHistoryOpen] = useState(false);
	const [pendingTaskStartAfterEditId, setPendingTaskStartAfterEditId] = useState<string | null>(null);
	const taskEditorResetRef = useRef<() => void>(() => {});
	const lastStreamErrorRef = useRef<string | null>(null);
	const handleProjectSwitchStart = useCallback(() => {
		setIsGitHistoryOpen(false);
		setIsProjectMemoryOpen(false);
		setPendingTaskStartAfterEditId(null);
		taskEditorResetRef.current();
	}, []);
	const {
		currentProjectId,
		activeProjectId,
		projects,
		workspaceState: streamedWorkspaceState,
		workspaceMetadata,
		sessionsByWorkspaceId,
		latestTaskReadyForReview,
		latestMcpAuthStatuses,
		clineSessionContextVersion,
		streamError,
		isRuntimeDisconnected,
		hasReceivedSnapshot,
		navigationCurrentProjectId,
		removingProjectId,
		hasNoProjects,
		isProjectSwitching,
		handleSelectProject,
		handleCancelProjectSwitch,
		handleAddProject,
		handleAddProjectSuccess,
		handleRemoveProject,
		isAddProjectDialogOpen,
		setIsAddProjectDialogOpen,
		pendingNativeGitInitPath,
		resetProjectNavigationState,
	} = useProjectNavigation({
		onProjectSwitchStart: handleProjectSwitchStart,
	});
	// A socket blip (sleep/wake, Wi-Fi hand-off) used to unmount the whole app on the first close,
	// which threw away the in-memory composer draft and live transcript. Keep the workspace mounted
	// behind a "Reconnecting…" banner and only fall back to the blocking screen after a sustained outage.
	const { showReconnecting, showBlockingFallback } = useConnectionGrace(isRuntimeDisconnected);
	const activeNotificationWorkspaceId = navigationCurrentProjectId;
	const isDocumentVisible = useDocumentVisibility();
	const {
		projectState,
		sessions,
		workspaceHydrationNonce,
		isWorkspaceStateRefreshing,
		isProjectStatePending,
		refreshWorkspaceState,
		resetWorkspaceSyncState,
		setWorkspaceRevision,
	} = useWorkspaceSync({
		activeProjectId,
		currentProjectId,
		streamedWorkspaceState,
		sessionsByWorkspaceId,
		hasReceivedSnapshot,
		isDocumentVisible,
	});
	/*
		The board and the session summaries of the project on screen come from the per-project store,
		not from component state: a cached project renders in the frame it is selected, and no
		project's cards or sessions are ever merged into another's. Writes go back into that project's
		entry, so a local edit travels with its project instead of dying with the next switch.
	*/
	const [emptyBoard] = useState<BoardData>(() => createInitialBoardData());
	const board = projectState?.board ?? emptyBoard;
	const activeProjectIdRef = useRef<string | null>(activeProjectId);
	activeProjectIdRef.current = activeProjectId;
	const setBoard = useCallback<Dispatch<SetStateAction<BoardData>>>((update) => {
		updateProjectBoard(activeProjectIdRef.current, update);
	}, []);
	const setSessions = useCallback<Dispatch<SetStateAction<Record<string, RuntimeTaskSessionSummary>>>>((update) => {
		updateProjectSessions(activeProjectIdRef.current, update);
	}, []);
	/*
		Persist only what the runtime is actually pointed at: during a cached switch the project on
		screen is not yet the stream's project, and writing one project's board into the other is the
		one mistake this cache cannot recover from.
	*/
	const canPersistWorkspaceState =
		activeProjectId !== null && activeProjectId === currentProjectId && projectState?.hydrated === true;
	const workspacePath = projectState?.path ?? null;
	const workspaceGit = projectState?.git ?? null;
	const workspaceRevision = projectState?.revision ?? null;
	const isInitialRuntimeLoad =
		!hasReceivedSnapshot && currentProjectId === null && projects.length === 0 && !streamError;
	/** True only while the project on screen has never been hydrated — never for a cached one. */
	const isAwaitingWorkspaceSnapshot = isProjectStatePending;
	const {
		config: runtimeProjectConfig,
		isLoading: isRuntimeProjectConfigLoading,
		refresh: refreshRuntimeProjectConfig,
	} = useRuntimeProjectConfig(currentProjectId);
	// One owner for the project's stored default base ref: the new-task dialog and the detail
	// sidebar's picker both read this value, so they cannot disagree.
	const {
		configuredDefaultBaseRef,
		isSaving: isDefaultBaseRefSaving,
		setDefaultBaseRef,
	} = useDefaultTaskBaseRef({
		workspaceId: currentProjectId,
		configuredDefaultBaseRef: runtimeProjectConfig?.defaultBaseRef ?? null,
		onSaved: refreshRuntimeProjectConfig,
	});
	const { isBlocked: isKanbanAccessBlocked, refresh: refreshKanbanAccess } = useKanbanAccessGate({
		workspaceId: currentProjectId,
	});
	const isTaskAgentReady = isTaskAgentSetupSatisfied(runtimeProjectConfig);
	const settingsWorkspaceId = navigationCurrentProjectId ?? currentProjectId;
	const { config: settingsRuntimeProjectConfig, refresh: refreshSettingsRuntimeProjectConfig } =
		useRuntimeProjectConfig(settingsWorkspaceId);
	const featurebaseFeedbackState = useFeaturebaseFeedbackWidget({
		workspaceId: settingsWorkspaceId,
		clineProviderSettings: settingsRuntimeProjectConfig?.clineProviderSettings ?? null,
	});
	const {
		isStartupOnboardingDialogOpen,
		handleOpenStartupOnboardingDialog,
		handleCloseStartupOnboardingDialog,
		handleSelectOnboardingAgent,
		handleOnboardingClineSetupSaved,
	} = useStartupOnboarding({
		currentProjectId,
		runtimeProjectConfig,
		isRuntimeProjectConfigLoading,
		isTaskAgentReady,
		refreshRuntimeProjectConfig,
		refreshSettingsRuntimeProjectConfig,
	});
	const {
		debugModeEnabled,
		isDebugDialogOpen,
		isResetAllStatePending,
		handleOpenDebugDialog,
		handleShowStartupOnboardingDialog,
		handleDebugDialogOpenChange,
		handleResetAllState,
	} = useDebugTools({
		runtimeProjectConfig,
		settingsRuntimeProjectConfig,
		onOpenStartupOnboardingDialog: handleOpenStartupOnboardingDialog,
	});
	const {
		markConnectionReady: markTerminalConnectionReady,
		prepareWaitForConnection: prepareWaitForTerminalConnectionReady,
	} = useTerminalConnectionReady();
	const readyForReviewNotificationsEnabled = runtimeProjectConfig?.readyForReviewNotificationsEnabled ?? true;
	const shortcuts = runtimeProjectConfig?.shortcuts ?? [];
	const selectedShortcutLabel = useMemo(() => {
		if (shortcuts.length === 0) {
			return null;
		}
		const configured = runtimeProjectConfig?.selectedShortcutLabel ?? null;
		if (configured && shortcuts.some((shortcut) => shortcut.label === configured)) {
			return configured;
		}
		return shortcuts[0]?.label ?? null;
	}, [runtimeProjectConfig?.selectedShortcutLabel, shortcuts]);
	const {
		upsertSession,
		probeTaskSessionLiveness,
		ensureTaskWorkspace,
		startTaskSession,
		stopTaskSession,
		sendTaskSessionInput,
		sendTaskChatMessage,
		cancelTaskChatTurn,
		forkTaskChatMessage,
		pruneTaskChatMessage,
		switchTaskChatProng,
		fetchTaskChatMessages,
		cleanupTaskWorkspace,
		fetchTaskWorkspaceInfo,
	} = useTaskSessions({
		currentProjectId,
		setSessions,
	});

	const { selectedTaskId, selectedCard, setSelectedTaskId, handleBack } = useDetailTaskNavigation({
		board,
		currentProjectId,
		isAwaitingWorkspaceSnapshot,
		isInitialRuntimeLoad,
		isProjectSwitching,
		isWorkspaceMetadataPending: isProjectStatePending,
		onDetailClosed: () => {
			setIsGitHistoryOpen(false);
		},
	});
	// The turn guard's question is answered from anywhere in the app: a stopped turn is a stopped
	// turn whether the user is looking at the card, the board or another panel. The dialog only
	// *auto-opens* — the card's own row above the composer asks the same question, so dismissing the
	// dialog never leaves a task locked (see `usePendingGuard`).
	const pendingGuard = usePendingGuard({
		workspaceId: currentProjectId,
		sessions,
		selectedTaskId,
	});
	const turnGuardConfirm = useTurnGuardConfirm(currentProjectId);
	const pendingGuardTaskId = pendingGuard.pending?.taskId ?? null;
	const pendingGuardTaskTitle = useMemo(
		() => (pendingGuardTaskId ? (findCardSelection(board, pendingGuardTaskId)?.card.title ?? null) : null),
		[board, pendingGuardTaskId],
	);

	// Cross-project attention: a waiting turn guard, a failed turn or an armed queued message in any
	// project the runtime is streaming — not only the open one. Derived from the session summaries
	// the socket already delivers (no per-card fetch), so it costs one pass over live sessions.
	const resolveActiveProjectTaskTitle = useCallback(
		(taskId: string) => findCardSelection(board, taskId)?.card.title ?? null,
		[board],
	);
	const attentionItems = useMemo(
		() =>
			collectTaskAttentionItems({
				sessionsByWorkspaceId,
				projects,
				activeWorkspaceId: currentProjectId,
				resolveActiveProjectTaskTitle,
			}),
		[sessionsByWorkspaceId, projects, currentProjectId, resolveActiveProjectTaskTitle],
	);
	// Opening an item is a project switch plus a card selection. The card only exists once the
	// target project's board is hydrated, so the selection is parked and applied by the effect
	// below — the same shape the "start after edit" jump uses.
	const [pendingAttentionTarget, setPendingAttentionTarget] = useState<{
		workspaceId: string;
		taskId: string;
	} | null>(null);
	const handleOpenAttentionItem = useCallback(
		(item: TaskAttentionItem) => {
			if (item.workspaceId !== currentProjectId) {
				setPendingAttentionTarget({ workspaceId: item.workspaceId, taskId: item.taskId });
				handleSelectProject(item.workspaceId);
				return;
			}
			setSelectedTaskId(item.taskId);
		},
		[currentProjectId, handleSelectProject, setSelectedTaskId],
	);
	useEffect(() => {
		if (!pendingAttentionTarget || pendingAttentionTarget.workspaceId !== currentProjectId) {
			return;
		}
		if (findCardSelection(board, pendingAttentionTarget.taskId)) {
			setSelectedTaskId(pendingAttentionTarget.taskId);
			setPendingAttentionTarget(null);
			return;
		}
		// The project is loaded and the card is not in it (deleted, moved to another project): drop
		// the jump instead of remembering it forever. While the board is still hydrating, wait.
		if (!isAwaitingWorkspaceSnapshot && !isProjectSwitching) {
			setPendingAttentionTarget(null);
		}
	}, [
		board,
		currentProjectId,
		isAwaitingWorkspaceSnapshot,
		isProjectSwitching,
		pendingAttentionTarget,
		setSelectedTaskId,
	]);

	// Focused time on the open card: any focused detail view (terminal tab, changes pane, git
	// actions, settings over it) counts; a background tab or a defocused window counts nothing.
	useTaskViewTracking({ workspaceId: currentProjectId, taskId: selectedCard?.card.id ?? null, enabled: true });
	const handleTasksCreated = useCallback(
		(taskIds: string[], dialogOpenMs: number) => {
			for (const taskId of taskIds) {
				void recordBeforeTaskTime(currentProjectId, { taskId, ms: dialogOpenMs }).catch(() => undefined);
			}
		},
		[currentProjectId],
	);

	useEffect(() => {
		replaceWorkspaceMetadata(workspaceMetadata);
	}, [workspaceMetadata]);

	useEffect(() => {
		if (!isProjectSwitching) {
			return;
		}
		resetWorkspaceMetadataStore();
	}, [isProjectSwitching]);

	const {
		displayedProjects,
		navigationProjectPath,
		shouldShowProjectLoadingState,
		isProjectListLoading,
		shouldUseNavigationPath,
	} = useProjectUiState({
		board,
		canPersistWorkspaceState,
		currentProjectId,
		projects,
		navigationCurrentProjectId,
		selectedTaskId,
		streamError,
		isProjectSwitching,
		isInitialRuntimeLoad,
		isAwaitingWorkspaceSnapshot,
		isWorkspaceMetadataPending: isProjectStatePending,
		hasReceivedSnapshot,
	});

	useReviewReadyNotifications({
		activeWorkspaceId: activeNotificationWorkspaceId,
		board,
		isDocumentVisible,
		latestTaskReadyForReview,
		taskSessions: sessions,
		readyForReviewNotificationsEnabled,
		workspacePath,
	});

	const { createTaskBranchOptions, defaultTaskBranchRef, missingDefaultBaseRef } = useTaskBranchOptions({
		workspaceGit,
		defaultBaseRef: configuredDefaultBaseRef,
	});
	const queueTaskStartAfterEdit = useCallback((taskId: string) => {
		setPendingTaskStartAfterEditId(taskId);
	}, []);

	const {
		isInlineTaskCreateOpen,
		newTaskPrompt,
		setNewTaskPrompt,
		newTaskImages,
		setNewTaskImages,
		newTaskStartInPlanMode,
		setNewTaskStartInPlanMode,
		newTaskAutoReviewEnabled,
		setNewTaskAutoReviewEnabled,
		newTaskAutoReviewMode,
		setNewTaskAutoReviewMode,
		isNewTaskStartInPlanModeDisabled,
		newTaskBranchRef,
		setNewTaskBranchRef,
		newTaskSetAsDefaultBaseRef,
		setNewTaskSetAsDefaultBaseRef,
		newTaskAgentId,
		setNewTaskAgentId,
		newTaskClineSettings,
		setNewTaskClineSettings,
		newTaskSkillId,
		setNewTaskSkillId,
		newTaskSkillName,
		setNewTaskSkillName,
		editingTaskId,
		isEditTaskDialogOpen,
		editTaskPrompt,
		setEditTaskPrompt,
		editTaskImages,
		setEditTaskImages,
		editTaskStartInPlanMode,
		setEditTaskStartInPlanMode,
		editTaskAutoReviewEnabled,
		setEditTaskAutoReviewEnabled,
		editTaskAutoReviewMode,
		setEditTaskAutoReviewMode,
		isEditTaskStartInPlanModeDisabled,
		editTaskBranchRef,
		setEditTaskBranchRef,
		editTaskAgentId,
		setEditTaskAgentId,
		editTaskClineSettings,
		setEditTaskClineSettings,
		editTaskSkillId,
		setEditTaskSkillId,
		editTaskSkillName,
		setEditTaskSkillName,
		handleOpenCreateTask,
		handleCancelCreateTask,
		handleOpenEditTask,
		handleCancelEditTask,
		handleExpandTaskEditToModal,
		handleEditTaskDialogOpenChange,
		handleDeleteEditedTask,
		handleSaveEditedTask,
		handleSaveAndStartEditedTask,
		handleSaveTaskTitle,
		handleCreateTask,
		handleCreateTasks,
		resetTaskEditorState,
	} = useTaskEditor({
		board,
		setBoard,
		createTaskBranchOptions,
		defaultTaskBranchRef,
		selectedAgentId: runtimeProjectConfig?.selectedAgentId ?? null,
		setSelectedTaskId,
		queueTaskStartAfterEdit,
	});

	// The new-task dialog's base ref is one-off unless its "Set as default" box is checked, in which
	// case the pick is also stored as the project default for future tasks.
	const handleNewTaskBranchRefChange = useCallback(
		(value: string) => {
			setNewTaskBranchRef(value);
			if (newTaskSetAsDefaultBaseRef) {
				void setDefaultBaseRef(value);
			}
		},
		[newTaskSetAsDefaultBaseRef, setDefaultBaseRef, setNewTaskBranchRef],
	);
	const handleNewTaskSetAsDefaultBaseRefChange = useCallback(
		(value: boolean) => {
			setNewTaskSetAsDefaultBaseRef(value);
			if (value && newTaskBranchRef) {
				void setDefaultBaseRef(newTaskBranchRef);
			}
		},
		[newTaskBranchRef, setDefaultBaseRef, setNewTaskSetAsDefaultBaseRef],
	);

	useEffect(() => {
		taskEditorResetRef.current = resetTaskEditorState;
	}, [resetTaskEditorState]);

	useEffect(() => {
		if (!isProjectSwitching) {
			return;
		}
		resetWorkspaceSyncState();
	}, [isProjectSwitching, resetWorkspaceSyncState]);

	useEffect(() => {
		if (!isProjectSwitching) {
			return;
		}
		resetTaskEditorState();
	}, [isProjectSwitching, resetTaskEditorState]);

	const {
		runningGitAction,
		branchReconcileHandoffToken,
		commitTaskLoadingById,
		openPrTaskLoadingById,
		agentCommitTaskLoadingById,
		agentOpenPrTaskLoadingById,
		agentFeatureTaskLoadingById,
		isDiscardingHomeWorkingChanges,
		gitActionError,
		gitActionErrorTitle,
		clearGitActionError,
		gitHistory,
		runGitAction,
		switchHomeBranch,
		discardHomeWorkingChanges,
		handleCommitTask,
		handleOpenPrTask,
		handleAgentCommitTask,
		handleAgentOpenPrTask,
		handleAgentFeatureTask,
		resetGitActionState,
	} = useGitActions({
		currentProjectId,
		board,
		selectedCard,
		runtimeProjectConfig,
		sendTaskSessionInput,
		sendTaskChatMessage,
		fetchTaskWorkspaceInfo,
		isGitHistoryOpen,
		refreshWorkspaceState,
	});
	const agentCommand = runtimeProjectConfig?.effectiveCommand ?? null;
	const {
		homeTerminalTaskId,
		isHomeTerminalOpen,
		isHomeTerminalStarting,
		homeTerminalPaneHeight,
		isDetailTerminalOpen,
		detailTerminalTaskId,
		isDetailTerminalStarting,
		detailTerminalPaneHeight,
		isHomeTerminalExpanded,
		isDetailTerminalExpanded,
		setHomeTerminalPaneHeight,
		setDetailTerminalPaneHeight,
		handleToggleExpandHomeTerminal,
		handleToggleExpandDetailTerminal,
		handleToggleHomeTerminal,
		handleToggleDetailTerminal,
		handleSendAgentCommandToHomeTerminal,
		handleSendAgentCommandToDetailTerminal,
		prepareTerminalForShortcut,
		resetBottomTerminalLayoutCustomizations,
		collapseHomeTerminal,
		collapseDetailTerminal,
		closeHomeTerminal,
		closeDetailTerminal,
		resetTerminalPanelsState,
	} = useTerminalPanels({
		currentProjectId,
		selectedCard,
		workspaceGit,
		agentCommand,
		upsertSession,
		sendTaskSessionInput,
	});
	const homeTerminalSummary = sessions[homeTerminalTaskId] ?? null;
	const homeSidebarAgentPanel = useHomeSidebarAgentPanel({
		currentProjectId,
		hasNoProjects,
		runtimeProjectConfig,
		clineSessionContextVersion,
		taskSessions: sessions,
		workspaceGit,
	});
	const { runningShortcutLabel, handleSelectShortcutLabel, handleRunShortcut, handleCreateShortcut } =
		useShortcutActions({
			currentProjectId,
			selectedShortcutLabel: runtimeProjectConfig?.selectedShortcutLabel,
			shortcuts,
			refreshRuntimeProjectConfig,
			prepareTerminalForShortcut,
			prepareWaitForTerminalConnectionReady,
			sendTaskSessionInput,
		});

	const persistWorkspaceStateAsync = useCallback(
		async (input: { workspaceId: string; payload: Parameters<typeof saveWorkspaceState>[1] }) =>
			await saveWorkspaceState(input.workspaceId, input.payload),
		[],
	);
	const handleWorkspaceStateConflict = useCallback(() => {
		showAppToast(
			{
				intent: "warning",
				icon: "warning-sign",
				message: "Workspace changed elsewhere. Synced latest state. Retry your last edit if needed.",
				timeout: 5000,
			},
			"workspace-state-conflict",
		);
	}, []);

	useWorkspacePersistence({
		board,
		sessions,
		currentProjectId,
		workspaceRevision,
		hydrationNonce: workspaceHydrationNonce,
		canPersistWorkspaceState,
		isDocumentVisible,
		isWorkspaceStateRefreshing,
		persistWorkspaceState: persistWorkspaceStateAsync,
		refetchWorkspaceState: refreshWorkspaceState,
		onWorkspaceRevisionChange: setWorkspaceRevision,
		onWorkspaceStateConflict: handleWorkspaceStateConflict,
	});

	useEffect(() => {
		if (!streamError) {
			lastStreamErrorRef.current = null;
			return;
		}
		const removedPath = parseRemovedProjectPathFromStreamError(streamError);
		if (removedPath !== null) {
			showAppToast(
				{
					intent: "danger",
					icon: "warning-sign",
					message: removedPath
						? `Project no longer exists and was removed: ${removedPath}`
						: "Project no longer exists and was removed.",
					timeout: 6000,
				},
				`project-removed-${removedPath || "unknown"}`,
			);
			lastStreamErrorRef.current = null;
			return;
		}
		if (isRuntimeDisconnected) {
			lastStreamErrorRef.current = streamError;
			return;
		}
		if (lastStreamErrorRef.current !== streamError) {
			notifyError(streamError, { key: `error:${streamError}` });
		}
		lastStreamErrorRef.current = streamError;
	}, [isRuntimeDisconnected, streamError]);

	useEffect(() => {
		resetTaskEditorState();
		setIsClearTrashDialogOpen(false);
		resetGitActionState();
		resetProjectNavigationState();
		resetTerminalPanelsState();
	}, [
		currentProjectId,
		resetGitActionState,
		resetProjectNavigationState,
		resetTaskEditorState,
		resetTerminalPanelsState,
	]);

	useEffect(() => {
		if (selectedCard) {
			return;
		}
		if (hasNoProjects || !currentProjectId) {
			if (isHomeTerminalOpen) {
				closeHomeTerminal();
			}
			return;
		}
	}, [closeHomeTerminal, currentProjectId, hasNoProjects, isHomeTerminalOpen, selectedCard]);
	const showHomeBottomTerminal = !selectedCard && !hasNoProjects && isHomeTerminalOpen;
	const homeTerminalSubtitle = useMemo(
		() => workspacePath ?? navigationProjectPath ?? null,
		[navigationProjectPath, workspacePath],
	);

	const handleOpenSettings = useCallback((section?: RuntimeSettingsSection) => {
		setSettingsInitialSection(section ?? null);
		setIsSettingsOpen(true);
	}, []);
	const handleOpenProjectMemory = useCallback(() => {
		setIsProjectMemoryOpen(true);
	}, []);
	const handleOpenProjectLinks = useCallback(() => {
		setIsProjectLinksOpen(true);
	}, []);
	const handleOpenUsage = useCallback(() => {
		setIsUsageOpen(true);
	}, []);
	const handleToggleGitHistory = useCallback(() => {
		if (hasNoProjects) {
			return;
		}
		setIsGitHistoryOpen((current) => !current);
	}, [hasNoProjects]);
	const handleCloseGitHistory = useCallback(() => {
		setIsGitHistoryOpen(false);
	}, []);

	const {
		handleProgrammaticCardMoveReady,
		handleCreateDependency,
		handleDeleteDependency,
		handleDragEnd,
		handleStartTask,
		handleStartAllBacklogTasks,
		handleDetailTaskDragEnd,
		handleCardSelect,
		handleMoveToTrash,
		handleMoveReviewCardToTrash,
		handleRestoreTaskFromTrash,
		handleCancelAutomaticTaskAction,
		handleOpenClearTrash,
		handleConfirmClearTrash,
		handleAppendSessionPrompt,
		handleSendSessionPrompt,
		handleResurrectTaskSession,
		pendingTaskSessionById,
		moveToTrashLoadingById,
		trashTaskCount,
	} = useBoardInteractions({
		board,
		setBoard,
		sessions,
		setSessions,
		selectedCard,
		selectedTaskId,
		currentProjectId,
		setSelectedTaskId,
		setIsClearTrashDialogOpen,
		setIsGitHistoryOpen,
		stopTaskSession,
		cleanupTaskWorkspace,
		ensureTaskWorkspace,
		startTaskSession,
		probeTaskSessionLiveness,
		fetchTaskWorkspaceInfo,
		sendTaskSessionInput,
		readyForReviewNotificationsEnabled,
	});

	const {
		handleCreateAndStartTask,
		handleCreateAndStartTasks,
		handleCreateStartAndOpenTask,
		handleStartTaskFromBoard,
		handleStartAllBacklogTasksFromBoard,
	} = useTaskStartActions({
		board,
		handleCreateTask,
		handleCreateTasks,
		handleStartTask,
		handleStartAllBacklogTasks,
		setSelectedTaskId,
	});

	useAppHotkeys({
		selectedCard,
		isDetailTerminalOpen,
		isHomeTerminalOpen: showHomeBottomTerminal,
		isHomeGitHistoryOpen: !selectedCard && isGitHistoryOpen,
		canUseCreateTaskShortcut: !hasNoProjects && currentProjectId !== null,
		handleToggleDetailTerminal,
		handleToggleHomeTerminal,
		handleToggleExpandDetailTerminal,
		handleToggleExpandHomeTerminal: handleToggleExpandHomeTerminal,
		handleOpenCreateTask,
		handleOpenSettings,
		handleToggleGitHistory,
		handleCloseGitHistory,
		onStartAllTasks: handleStartAllBacklogTasksFromBoard,
	});

	useEffect(() => {
		if (!pendingTaskStartAfterEditId) {
			return;
		}
		const selection = findCardSelection(board, pendingTaskStartAfterEditId);
		if (!selection || selection.column.id !== "backlog") {
			return;
		}
		handleStartTaskFromBoard(pendingTaskStartAfterEditId);
		setPendingTaskStartAfterEditId(null);
	}, [board, handleStartTaskFromBoard, pendingTaskStartAfterEditId]);

	const detailSession = selectedCard
		? (sessions[selectedCard.card.id] ?? createIdleTaskSession(selectedCard.card.id))
		: null;
	const detailTerminalSummary = detailTerminalTaskId ? (sessions[detailTerminalTaskId] ?? null) : null;
	const detailTerminalSubtitle = useMemo(() => {
		if (!selectedCard) {
			return null;
		}
		return (
			getTaskWorkspaceInfo(selectedCard.card.id, selectedCard.card.baseRef)?.path ??
			getTaskWorkspaceSnapshot(selectedCard.card.id)?.path ??
			null
		);
	}, [selectedCard]);

	const runtimeHint = useMemo(() => {
		return getTaskAgentNavbarHint(runtimeProjectConfig, {
			shouldUseNavigationPath,
		});
	}, [runtimeProjectConfig, shouldUseNavigationPath]);

	// Shown in the sidebar header: how many tasks have an agent turn in flight right now, across
	// every registered project. The runtime computes each project's count from live sessions (not
	// the columns), so a card waiting in Review is never counted and a project worked in the
	// background keeps the header honest while the user looks at another one.
	const runningTaskCount = useMemo(() => countRunningTasksAcrossProjects(projects), [projects]);

	const activeWorkspacePath = selectedCard
		? (getTaskWorkspaceInfo(selectedCard.card.id, selectedCard.card.baseRef)?.path ??
			getTaskWorkspaceSnapshot(selectedCard.card.id)?.path ??
			workspacePath ??
			undefined)
		: shouldUseNavigationPath
			? (navigationProjectPath ?? undefined)
			: (workspacePath ?? undefined);

	const activeWorkspaceHint = useMemo(() => {
		if (!selectedCard) {
			return undefined;
		}
		const activeSelectedTaskWorkspaceInfo = getTaskWorkspaceInfo(selectedCard.card.id, selectedCard.card.baseRef);
		if (!activeSelectedTaskWorkspaceInfo) {
			return undefined;
		}
		if (!activeSelectedTaskWorkspaceInfo.exists) {
			return selectedCard.column.id === "trash" ? "Task worktree deleted" : "Task worktree not created yet";
		}
		return undefined;
	}, [selectedCard]);

	const sidebarLayout = useProjectNavigationLayout();
	const handleToggleSidebar = useCallback(() => {
		sidebarLayout.setSidebarCollapsed(!sidebarLayout.isCollapsed);
	}, [sidebarLayout]);

	const navbarWorkspacePath = hasNoProjects ? undefined : activeWorkspacePath;
	const navbarWorkspaceHint = hasNoProjects ? undefined : activeWorkspaceHint;
	const navbarRuntimeHint = hasNoProjects ? undefined : runtimeHint;
	const shouldHideProjectDependentTopBarActions =
		!selectedCard && (isProjectSwitching || isAwaitingWorkspaceSnapshot || isProjectStatePending);
	const switchingProjectName = useMemo(() => {
		if (!isProjectSwitching || !navigationCurrentProjectId) {
			return null;
		}
		return displayedProjects.find((project) => project.id === navigationCurrentProjectId)?.name ?? null;
	}, [displayedProjects, isProjectSwitching, navigationCurrentProjectId]);

	const {
		openTargetOptions,
		selectedOpenTargetId,
		onSelectOpenTarget,
		onOpenWorkspace,
		canOpenWorkspace,
		isOpeningWorkspace,
	} = useOpenWorkspace({
		currentProjectId,
		workspacePath: activeWorkspacePath,
	});
	const defaultTaskClineProviderId =
		runtimeProjectConfig?.clineProviderSettings?.providerId ??
		runtimeProjectConfig?.clineProviderSettings?.oauthProvider ??
		null;
	const handleClineTaskSettingsChangedForTask = useCallback(
		({
			providerId,
			modelId,
			reasoningEffort,
		}: {
			providerId: string;
			modelId: string;
			reasoningEffort: RuntimeClineReasoningEffort | "";
		}) => {
			if (!selectedCard) {
				return;
			}
			const taskId = selectedCard.card.id;
			setBoard((currentBoard) => {
				const result = applyTaskDetailClineSettingsChange(
					currentBoard,
					taskId,
					{
						providerId,
						modelId,
						reasoningEffort,
					},
					{
						providerId: defaultTaskClineProviderId,
						modelId: runtimeProjectConfig?.clineProviderSettings?.modelId ?? null,
					},
				);
				return result.updated ? result.board : currentBoard;
			});
		},
		[defaultTaskClineProviderId, runtimeProjectConfig, selectedCard, setBoard],
	);

	const handleCreateDialogOpenChange = useCallback(
		(open: boolean) => {
			if (!open) {
				handleCancelCreateTask();
			}
		},
		[handleCancelCreateTask],
	);

	// The inline editor must live on exactly one surface at a time. The detail view
	// keeps the hidden home board mounted, so mounting the editor in both places
	// gives each copy a document-level click-outside handler that closes the other.
	// While the edit dialog is open, neither inline editor should mount.
	const inlineEditorTaskId = isEditTaskDialogOpen ? null : editingTaskId;
	const skillsActive = isInlineTaskCreateOpen || isEditTaskDialogOpen || isSkillsDialogOpen;
	const { skills: availableSkills } = useSkills({ workspaceId: currentProjectId, active: skillsActive });

	// Promoting a skill is a task: one deterministic command writes the skill and rewrites the
	// project's skills index, and the landing commits both. Handing it to the board keeps every
	// guardrail (worktree, integration, push, review) in play.
	const handlePromoteSkill = useCallback(
		(skill: { name: string; slug: string; description: string }) => {
			const baseRef = newTaskBranchRef || defaultTaskBranchRef;
			if (!baseRef) {
				notifyError("A promotion task needs a base branch, and this project has none yet.");
				return;
			}
			const created = addTaskToColumnWithResult(board, "backlog", {
				title: `Promote skill: ${skill.name}`,
				prompt: buildSkillPromotionPrompt(skill),
				baseRef,
			});
			setBoard(created.board);
			setIsSkillsDialogOpen(false);
			showAppToast({
				intent: "success",
				message: `Promotion task created for "${skill.name}" — start it from Backlog.`,
			});
		},
		[board, defaultTaskBranchRef, newTaskBranchRef, setBoard],
	);
	const homeBoardOwnsInlineEditor = !selectedCard;
	const detailOwnsInlineEditor = Boolean(selectedCard);

	const inlineTaskEditor = inlineEditorTaskId ? (
		<TaskInlineCreateCard
			prompt={editTaskPrompt}
			onPromptChange={setEditTaskPrompt}
			images={editTaskImages}
			onImagesChange={setEditTaskImages}
			onCreate={handleSaveEditedTask}
			onCreateAndStart={handleSaveAndStartEditedTask}
			onCancel={handleCancelEditTask}
			onExpandToModal={handleExpandTaskEditToModal}
			onDelete={handleDeleteEditedTask}
			startInPlanMode={editTaskStartInPlanMode}
			onStartInPlanModeChange={setEditTaskStartInPlanMode}
			startInPlanModeDisabled={isEditTaskStartInPlanModeDisabled}
			autoReviewEnabled={editTaskAutoReviewEnabled}
			onAutoReviewEnabledChange={setEditTaskAutoReviewEnabled}
			autoReviewMode={editTaskAutoReviewMode}
			onAutoReviewModeChange={setEditTaskAutoReviewMode}
			workspaceId={currentProjectId}
			branchRef={editTaskBranchRef}
			branchOptions={createTaskBranchOptions}
			onBranchRefChange={setEditTaskBranchRef}
			agentId={editTaskAgentId}
			onAgentIdChange={setEditTaskAgentId}
			clineSettings={editTaskClineSettings}
			onClineSettingsChange={setEditTaskClineSettings}
			defaultAgentId={runtimeProjectConfig?.selectedAgentId ?? null}
			defaultProviderId={defaultTaskClineProviderId}
			defaultModelId={runtimeProjectConfig?.clineProviderSettings?.modelId ?? null}
			defaultReasoningEffort={runtimeProjectConfig?.clineProviderSettings?.reasoningEffort ?? null}
			mode="edit"
			idPrefix={`inline-edit-task-${editingTaskId}`}
		/>
	) : undefined;

	// A transient disconnect is handled by `useConnectionGrace`, which keeps this whole tree mounted
	// behind a "Reconnecting…" banner so the composer draft and live transcript survive the blip.
	// Only a sustained outage swaps in the blocking fallback.
	if (showBlockingFallback) {
		return <RuntimeDisconnectedFallback />;
	}
	if (isKanbanAccessBlocked) {
		return <KanbanAccessBlockedFallback />;
	}

	return (
		<LayoutCustomizationsProvider onResetBottomTerminalLayoutCustomizations={resetBottomTerminalLayoutCustomizations}>
			<div className="flex h-[100svh] min-w-0 overflow-hidden">
				{showReconnecting ? <ReconnectingBanner /> : null}
				{!selectedCard ? (
					<ProjectNavigationPanel
						projects={displayedProjects}
						isLoadingProjects={isProjectListLoading}
						currentProjectId={navigationCurrentProjectId}
						removingProjectId={removingProjectId}
						activeSection={homeSidebarSection}
						onActiveSectionChange={setHomeSidebarSection}
						canShowAgentSection={!hasNoProjects && Boolean(currentProjectId)}
						agentSectionContent={homeSidebarAgentPanel}
						selectedAgentId={settingsRuntimeProjectConfig?.selectedAgentId ?? null}
						clineProviderSettings={settingsRuntimeProjectConfig?.clineProviderSettings ?? null}
						featurebaseFeedbackState={featurebaseFeedbackState}
						onSelectProject={(projectId) => {
							void handleSelectProject(projectId);
						}}
						onRemoveProject={handleRemoveProject}
						onAddProject={() => {
							void handleAddProject();
						}}
						sidebarWidth={sidebarLayout.sidebarWidth}
						setExpandedSidebarWidth={sidebarLayout.setExpandedSidebarWidth}
						isCollapsed={sidebarLayout.isCollapsed}
						setSidebarCollapsed={sidebarLayout.setSidebarCollapsed}
						runningTaskCount={runningTaskCount}
					/>
				) : null}
				<div className="flex flex-col flex-1 min-w-0 overflow-hidden">
					<TopBar
						onToggleSidebar={!selectedCard ? handleToggleSidebar : undefined}
						onCreateTask={
							hasNoProjects || !currentProjectId || shouldHideProjectDependentTopBarActions
								? undefined
								: handleOpenCreateTask
						}
						onBack={selectedCard ? handleBack : undefined}
						workspacePath={navbarWorkspacePath}
						isWorkspacePathLoading={shouldShowProjectLoadingState}
						workspaceHint={navbarWorkspaceHint}
						runtimeHint={navbarRuntimeHint}
						selectedTaskId={selectedCard?.card.id ?? null}
						selectedTaskBaseRef={selectedCard?.card.baseRef ?? null}
						currentProjectId={currentProjectId}
						branchReconcileHandoffToken={branchReconcileHandoffToken}
						onRefreshGitHistory={gitHistory.refresh}
						showHomeGitSummary={!hasNoProjects && !selectedCard}
						runningGitAction={selectedCard || hasNoProjects ? null : runningGitAction}
						onGitFetch={
							selectedCard
								? undefined
								: () => {
										void runGitAction("fetch");
									}
						}
						onGitPull={
							selectedCard
								? undefined
								: () => {
										void runGitAction("pull");
									}
						}
						onGitPush={
							selectedCard
								? undefined
								: () => {
										void runGitAction("push");
									}
						}
						onToggleTerminal={
							hasNoProjects ? undefined : selectedCard ? handleToggleDetailTerminal : handleToggleHomeTerminal
						}
						isTerminalOpen={selectedCard ? isDetailTerminalOpen : showHomeBottomTerminal}
						isTerminalLoading={selectedCard ? isDetailTerminalStarting : isHomeTerminalStarting}
						onOpenSettings={handleOpenSettings}
						onOpenProjectMemory={hasNoProjects ? undefined : handleOpenProjectMemory}
						onOpenProjectLinks={hasNoProjects ? undefined : handleOpenProjectLinks}
						usageOverview={usage.overview}
						onOpenUsage={handleOpenUsage}
						attentionItems={attentionItems}
						onOpenAttentionItem={handleOpenAttentionItem}
						showDebugButton={debugModeEnabled}
						onOpenDebugDialog={debugModeEnabled ? handleOpenDebugDialog : undefined}
						shortcuts={shortcuts}
						selectedShortcutLabel={selectedShortcutLabel}
						onSelectShortcutLabel={handleSelectShortcutLabel}
						runningShortcutLabel={runningShortcutLabel}
						onRunShortcut={handleRunShortcut}
						onCreateFirstShortcut={currentProjectId ? handleCreateShortcut : undefined}
						openTargetOptions={openTargetOptions}
						selectedOpenTargetId={selectedOpenTargetId}
						onSelectOpenTarget={onSelectOpenTarget}
						onOpenWorkspace={onOpenWorkspace}
						canOpenWorkspace={canOpenWorkspace}
						isOpeningWorkspace={isOpeningWorkspace}
						onToggleGitHistory={hasNoProjects ? undefined : handleToggleGitHistory}
						isGitHistoryOpen={isGitHistoryOpen}
						hideProjectDependentActions={shouldHideProjectDependentTopBarActions}
					/>
					<div className="relative flex flex-1 min-h-0 min-w-0 overflow-hidden">
						{isProjectSwitching ? (
							<ProjectSwitchingOverlay projectName={switchingProjectName} onCancel={handleCancelProjectSwitch} />
						) : null}
						<div
							className="kb-home-layout"
							aria-hidden={selectedCard ? true : undefined}
							style={selectedCard ? { visibility: "hidden" } : undefined}
						>
							{shouldShowProjectLoadingState ? (
								<div className="flex flex-1 min-h-0 items-center justify-center bg-surface-0">
									<Spinner size={30} />
								</div>
							) : hasNoProjects ? (
								<div className="flex flex-1 min-h-0 items-center justify-center bg-surface-0 p-6">
									<div className="flex flex-col items-center justify-center gap-3 text-text-tertiary">
										<FolderOpen size={48} strokeWidth={1} />
										<h3 className="text-sm font-semibold text-text-primary">No projects yet</h3>
										<p className="text-[13px] text-text-secondary">
											Add a git repository to start using Kanban.
										</p>
										<Button
											variant="primary"
											onClick={() => {
												void handleAddProject();
											}}
										>
											Add Project
										</Button>
									</div>
								</div>
							) : (
								<div className="flex flex-1 flex-col min-h-0 min-w-0">
									<div className="flex flex-1 min-h-0 min-w-0">
										{isGitHistoryOpen ? (
											<GitHistoryView
												workspaceId={currentProjectId}
												gitHistory={gitHistory}
												onCheckoutBranch={(branch) => {
													void switchHomeBranch(branch);
												}}
												onDiscardWorkingChanges={() => {
													void discardHomeWorkingChanges();
												}}
												isDiscardWorkingChangesPending={isDiscardingHomeWorkingChanges}
											/>
										) : (
											<KanbanBoard
												data={board}
												taskSessions={sessions}
												workspacePath={workspacePath}
												onCardSelect={handleCardSelect}
												onCreateTask={handleOpenCreateTask}
												onStartTask={handleStartTaskFromBoard}
												onStartAllTasks={handleStartAllBacklogTasksFromBoard}
												onClearTrash={handleOpenClearTrash}
												editingTaskId={homeBoardOwnsInlineEditor ? inlineEditorTaskId : null}
												inlineTaskEditor={homeBoardOwnsInlineEditor ? inlineTaskEditor : undefined}
												onEditTask={handleOpenEditTask}
												onSaveTaskTitle={handleSaveTaskTitle}
												onCommitTask={handleCommitTask}
												onOpenPrTask={handleOpenPrTask}
												onCancelAutomaticTaskAction={handleCancelAutomaticTaskAction}
												commitTaskLoadingById={commitTaskLoadingById}
												openPrTaskLoadingById={openPrTaskLoadingById}
												moveToTrashLoadingById={moveToTrashLoadingById}
												pendingTaskSessionById={pendingTaskSessionById}
												onMoveToTrashTask={handleMoveReviewCardToTrash}
												onRestoreFromTrashTask={handleRestoreTaskFromTrash}
												dependencies={board.dependencies}
												onCreateDependency={handleCreateDependency}
												onDeleteDependency={handleDeleteDependency}
												onRequestProgrammaticCardMoveReady={
													selectedCard ? undefined : handleProgrammaticCardMoveReady
												}
												onDragEnd={handleDragEnd}
												defaultClineModelId={runtimeProjectConfig?.clineProviderSettings?.modelId ?? null}
											/>
										)}
									</div>
									{showHomeBottomTerminal ? (
										<ResizableBottomPane
											minHeight={200}
											initialHeight={homeTerminalPaneHeight}
											onHeightChange={setHomeTerminalPaneHeight}
											onCollapse={collapseHomeTerminal}
											isExpanded={isHomeTerminalExpanded}
										>
											<div
												style={{
													display: "flex",
													flex: "1 1 0",
													minWidth: 0,
													paddingLeft: 12,
													paddingRight: 12,
												}}
											>
												<AgentTerminalPanel
													key={`home-shell-${homeTerminalTaskId}`}
													taskId={homeTerminalTaskId}
													workspaceId={currentProjectId}
													summary={homeTerminalSummary}
													onSummary={upsertSession}
													showSessionToolbar={false}
													autoFocus
													onClose={closeHomeTerminal}
													minimalHeaderTitle="Terminal"
													minimalHeaderSubtitle={homeTerminalSubtitle}
													panelBackgroundColor="var(--color-surface-1)"
													terminalBackgroundColor={terminalThemeColors.surfaceRaised}
													cursorColor={terminalThemeColors.textPrimary}
													onConnectionReady={markTerminalConnectionReady}
													agentCommand={agentCommand}
													onSendAgentCommand={handleSendAgentCommandToHomeTerminal}
													isExpanded={isHomeTerminalExpanded}
													onToggleExpand={handleToggleExpandHomeTerminal}
												/>
											</div>
										</ResizableBottomPane>
									) : null}
								</div>
							)}
						</div>
						{selectedCard && detailSession ? (
							<div className="absolute inset-0 flex min-h-0 min-w-0">
								<CardDetailView
									selection={selectedCard}
									currentProjectId={currentProjectId}
									workspacePath={workspacePath}
									selectedAgentId={runtimeProjectConfig?.selectedAgentId ?? null}
									runtimeConfig={runtimeProjectConfig ?? null}
									sessionSummary={detailSession}
									taskSessions={sessions}
									onSessionSummary={upsertSession}
									onCardSelect={handleCardSelect}
									onTaskDragEnd={handleDetailTaskDragEnd}
									onCreateTask={handleOpenCreateTask}
									onStartTask={handleStartTaskFromBoard}
									onStartAllTasks={handleStartAllBacklogTasksFromBoard}
									onClearTrash={handleOpenClearTrash}
									editingTaskId={detailOwnsInlineEditor ? inlineEditorTaskId : null}
									inlineTaskEditor={detailOwnsInlineEditor ? inlineTaskEditor : undefined}
									onEditTask={(task) => {
										handleOpenEditTask(task, { preserveDetailSelection: true });
									}}
									onSaveTaskTitle={handleSaveTaskTitle}
									onCommitTask={handleCommitTask}
									onOpenPrTask={handleOpenPrTask}
									onAgentCommitTask={handleAgentCommitTask}
									onAgentOpenPrTask={handleAgentOpenPrTask}
									onAgentFeatureTask={handleAgentFeatureTask}
									commitTaskLoadingById={commitTaskLoadingById}
									openPrTaskLoadingById={openPrTaskLoadingById}
									agentCommitTaskLoadingById={agentCommitTaskLoadingById}
									agentOpenPrTaskLoadingById={agentOpenPrTaskLoadingById}
									agentFeatureTaskLoadingById={agentFeatureTaskLoadingById}
									moveToTrashLoadingById={moveToTrashLoadingById}
									onResurrectTaskSession={handleResurrectTaskSession}
									pendingTaskSessionById={pendingTaskSessionById}
									onMoveReviewCardToTrash={handleMoveReviewCardToTrash}
									onRestoreTaskFromTrash={handleRestoreTaskFromTrash}
									onCancelAutomaticTaskAction={handleCancelAutomaticTaskAction}
									onAddReviewComments={(taskId: string, text: string) => {
										void handleAppendSessionPrompt(taskId, text);
									}}
									onSendReviewComments={(taskId: string, text: string) => {
										void handleSendSessionPrompt(taskId, text);
									}}
									onSendTaskPrompt={handleSendSessionPrompt}
									onSendClineChatMessage={sendTaskChatMessage}
									onCancelClineChatTurn={cancelTaskChatTurn}
									onLoadClineChatMessages={fetchTaskChatMessages}
									onForkClineChatMessage={forkTaskChatMessage}
									onPruneClineChatMessage={pruneTaskChatMessage}
									onSwitchClineChatProng={switchTaskChatProng}
									onMoveToTrash={handleMoveToTrash}
									isMoveToTrashLoading={moveToTrashLoadingById[selectedCard.card.id] ?? false}
									gitHistoryPanel={
										isGitHistoryOpen ? (
											<GitHistoryView workspaceId={currentProjectId} gitHistory={gitHistory} />
										) : undefined
									}
									onCloseGitHistory={handleCloseGitHistory}
									bottomTerminalOpen={isDetailTerminalOpen}
									bottomTerminalTaskId={detailTerminalTaskId}
									bottomTerminalSummary={detailTerminalSummary}
									bottomTerminalSubtitle={detailTerminalSubtitle}
									onBottomTerminalClose={closeDetailTerminal}
									onBottomTerminalCollapse={collapseDetailTerminal}
									bottomTerminalPaneHeight={detailTerminalPaneHeight}
									onBottomTerminalPaneHeightChange={setDetailTerminalPaneHeight}
									onBottomTerminalConnectionReady={markTerminalConnectionReady}
									bottomTerminalAgentCommand={agentCommand}
									onBottomTerminalSendAgentCommand={handleSendAgentCommandToDetailTerminal}
									isBottomTerminalExpanded={isDetailTerminalExpanded}
									onBottomTerminalToggleExpand={handleToggleExpandDetailTerminal}
									isDocumentVisible={isDocumentVisible}
									onClineSettingsSaved={refreshRuntimeProjectConfig}
									onTaskClineSettingsChanged={handleClineTaskSettingsChangedForTask}
								/>
							</div>
						) : null}
					</div>
				</div>
				<ProjectMemoryDialog
					open={isProjectMemoryOpen}
					workspaceId={currentProjectId}
					workspacePath={workspacePath}
					onOpenChange={setIsProjectMemoryOpen}
				/>
				<LinkedProjectsDialog
					open={isProjectLinksOpen}
					workspaceId={currentProjectId}
					onOpenChange={setIsProjectLinksOpen}
				/>
				<UsageDialog
					open={isUsageOpen}
					onOpenChange={setIsUsageOpen}
					overview={usage.overview}
					isLoading={usage.isLoading}
					isError={usage.isError}
					range={usage.range}
					onRangeChange={usage.setRange}
				/>
				<RuntimeSettingsDialog
					open={isSettingsOpen}
					workspaceId={settingsWorkspaceId}
					initialConfig={settingsRuntimeProjectConfig}
					liveMcpAuthStatuses={latestMcpAuthStatuses}
					initialSection={settingsInitialSection}
					onOpenChange={(nextOpen) => {
						setIsSettingsOpen(nextOpen);
						if (!nextOpen) {
							setSettingsInitialSection(null);
						}
					}}
					onSaved={() => {
						refreshRuntimeProjectConfig();
						refreshSettingsRuntimeProjectConfig();
					}}
					onAccountSwitched={refreshKanbanAccess}
				/>
				<DebugDialog
					open={isDebugDialogOpen}
					onOpenChange={handleDebugDialogOpenChange}
					isResetAllStatePending={isResetAllStatePending}
					onShowStartupOnboardingDialog={handleShowStartupOnboardingDialog}
					onResetAllState={handleResetAllState}
				/>
				<TaskCreateDialog
					open={isInlineTaskCreateOpen}
					onOpenChange={handleCreateDialogOpenChange}
					prompt={newTaskPrompt}
					onPromptChange={setNewTaskPrompt}
					images={newTaskImages}
					onImagesChange={setNewTaskImages}
					skills={availableSkills}
					skillId={newTaskSkillId}
					skillName={newTaskSkillName}
					onSkillSelect={(skill) => {
						setNewTaskSkillId(skill?.id ?? null);
						setNewTaskSkillName(skill?.name ?? null);
					}}
					onManageSkills={() => setIsSkillsDialogOpen(true)}
					onCreate={handleCreateTask}
					onCreateAndStart={handleCreateAndStartTask}
					onCreateStartAndOpen={handleCreateStartAndOpenTask}
					onTasksCreated={handleTasksCreated}
					onCreateMultiple={handleCreateTasks}
					onCreateAndStartMultiple={handleCreateAndStartTasks}
					startInPlanMode={newTaskStartInPlanMode}
					onStartInPlanModeChange={setNewTaskStartInPlanMode}
					startInPlanModeDisabled={isNewTaskStartInPlanModeDisabled}
					autoReviewEnabled={newTaskAutoReviewEnabled}
					onAutoReviewEnabledChange={setNewTaskAutoReviewEnabled}
					autoReviewMode={newTaskAutoReviewMode}
					onAutoReviewModeChange={setNewTaskAutoReviewMode}
					workspaceId={currentProjectId}
					branchRef={newTaskBranchRef}
					branchOptions={createTaskBranchOptions}
					onBranchRefChange={handleNewTaskBranchRefChange}
					setAsDefaultBaseRef={newTaskSetAsDefaultBaseRef}
					onSetAsDefaultBaseRefChange={handleNewTaskSetAsDefaultBaseRefChange}
					isDefaultBaseRefSaving={isDefaultBaseRefSaving}
					missingDefaultBaseRef={missingDefaultBaseRef}
					defaultBaseRef={defaultTaskBranchRef}
					agentId={newTaskAgentId}
					onAgentIdChange={setNewTaskAgentId}
					clineSettings={newTaskClineSettings}
					onClineSettingsChange={setNewTaskClineSettings}
					defaultAgentId={runtimeProjectConfig?.selectedAgentId ?? null}
					defaultProviderId={defaultTaskClineProviderId}
					defaultModelId={runtimeProjectConfig?.clineProviderSettings?.modelId ?? null}
					defaultReasoningEffort={runtimeProjectConfig?.clineProviderSettings?.reasoningEffort ?? null}
				/>
				<TaskCreateDialog
					variant="edit"
					open={isEditTaskDialogOpen}
					onOpenChange={handleEditTaskDialogOpenChange}
					onDelete={handleDeleteEditedTask}
					prompt={editTaskPrompt}
					onPromptChange={setEditTaskPrompt}
					images={editTaskImages}
					onImagesChange={setEditTaskImages}
					skills={availableSkills}
					skillId={editTaskSkillId}
					skillName={editTaskSkillName}
					onSkillSelect={(skill) => {
						setEditTaskSkillId(skill?.id ?? null);
						setEditTaskSkillName(skill?.name ?? null);
					}}
					onManageSkills={() => setIsSkillsDialogOpen(true)}
					onCreate={handleSaveEditedTask}
					onCreateAndStart={() => {
						handleSaveAndStartEditedTask();
						return null;
					}}
					onCreateMultiple={handleCreateTasks}
					startInPlanMode={editTaskStartInPlanMode}
					onStartInPlanModeChange={setEditTaskStartInPlanMode}
					startInPlanModeDisabled={isEditTaskStartInPlanModeDisabled}
					autoReviewEnabled={editTaskAutoReviewEnabled}
					onAutoReviewEnabledChange={setEditTaskAutoReviewEnabled}
					autoReviewMode={editTaskAutoReviewMode}
					onAutoReviewModeChange={setEditTaskAutoReviewMode}
					workspaceId={currentProjectId}
					branchRef={editTaskBranchRef}
					branchOptions={createTaskBranchOptions}
					onBranchRefChange={setEditTaskBranchRef}
					agentId={editTaskAgentId}
					onAgentIdChange={setEditTaskAgentId}
					clineSettings={editTaskClineSettings}
					onClineSettingsChange={setEditTaskClineSettings}
					defaultAgentId={runtimeProjectConfig?.selectedAgentId ?? null}
					defaultProviderId={defaultTaskClineProviderId}
					defaultModelId={runtimeProjectConfig?.clineProviderSettings?.modelId ?? null}
					defaultReasoningEffort={runtimeProjectConfig?.clineProviderSettings?.reasoningEffort ?? null}
				/>
				<SkillsDialog
					open={isSkillsDialogOpen}
					onOpenChange={setIsSkillsDialogOpen}
					workspaceId={currentProjectId}
					onPromote={handlePromoteSkill}
				/>
				<ClearTrashDialog
					open={isClearTrashDialogOpen}
					taskCount={trashTaskCount}
					onCancel={() => setIsClearTrashDialogOpen(false)}
					onConfirm={handleConfirmClearTrash}
				/>
				<TurnGuardDialog
					pending={pendingGuard.pending?.guard ?? null}
					taskTitle={pendingGuardTaskTitle}
					isConfirming={
						pendingGuard.pending !== null && turnGuardConfirm.confirmingTaskId === pendingGuard.pending.taskId
					}
					onConfirm={() => {
						const taskId = pendingGuard.pending?.taskId;
						if (taskId) {
							void turnGuardConfirm.confirm(taskId);
						}
					}}
					onDismiss={pendingGuard.dismiss}
				/>
				<StartupOnboardingDialog
					open={isStartupOnboardingDialogOpen}
					onClose={handleCloseStartupOnboardingDialog}
					selectedAgentId={runtimeProjectConfig?.selectedAgentId ?? null}
					agents={runtimeProjectConfig?.agents ?? []}
					clineProviderSettings={runtimeProjectConfig?.clineProviderSettings ?? null}
					workspaceId={currentProjectId}
					runtimeConfig={runtimeProjectConfig ?? null}
					onSelectAgent={handleSelectOnboardingAgent}
					onClineSetupSaved={handleOnboardingClineSetupSaved}
				/>

				<AddProjectDialog
					open={isAddProjectDialogOpen}
					onOpenChange={setIsAddProjectDialogOpen}
					onProjectAdded={handleAddProjectSuccess}
					currentProjectId={currentProjectId}
					initialGitInitPath={pendingNativeGitInitPath}
				/>

				<UpdateNotificationController />

				<AlertDialog
					open={gitActionError !== null}
					onOpenChange={(open) => {
						if (!open) {
							clearGitActionError();
						}
					}}
				>
					<AlertDialogHeader>
						<AlertDialogTitle>{gitActionErrorTitle}</AlertDialogTitle>
					</AlertDialogHeader>
					<AlertDialogBody>
						<p>{gitActionError?.message}</p>
						{gitActionError?.action === "pull" ? (
							<p className="text-text-tertiary">
								A pull only ever fast-forwards. If the branch has its own commits, use the ⇅ control next to the
								branch name to rebase or merge it.
							</p>
						) : null}
						{gitActionError?.output ? (
							<pre className="max-h-[220px] overflow-auto rounded-md bg-surface-0 p-3 font-mono text-xs text-text-secondary whitespace-pre-wrap">
								{gitActionError.output}
							</pre>
						) : null}
					</AlertDialogBody>
					<AlertDialogFooter className="justify-end">
						<AlertDialogAction asChild>
							<Button variant="default" onClick={clearGitActionError}>
								Close
							</Button>
						</AlertDialogAction>
					</AlertDialogFooter>
				</AlertDialog>
			</div>
		</LayoutCustomizationsProvider>
	);
}
