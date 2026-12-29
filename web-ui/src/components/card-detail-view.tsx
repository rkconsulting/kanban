import type { DropResult } from "@hello-pangea/dnd";
import { Files, GitCompareArrows, MessageSquare, PanelRightOpen } from "lucide-react";
import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useHotkeys } from "react-hotkeys-hook";
import type { TaskKnowledgePromptTemplates } from "@/agent-actions/task-knowledge-prompts";
import { AgentTerminalPanel } from "@/components/detail-panels/agent-terminal-panel";
import { ChangesPane } from "@/components/detail-panels/changes-pane";
import { ClineAgentChatPanel, type ClineAgentChatPanelHandle } from "@/components/detail-panels/cline-agent-chat-panel";
import { ColumnContextPanel } from "@/components/detail-panels/column-context-panel";
import type { DiffLineComment } from "@/components/detail-panels/diff-viewer-panel";
import { FileTreePanel } from "@/components/detail-panels/file-tree-panel";
import { DoneCardActions } from "@/components/shared/done-card-actions";
import { LinkedCheckoutsSection } from "@/components/shared/linked-checkouts-section";
import { TaskTimeSection } from "@/components/shared/task-time-section";
import { TaskTimeDialog } from "@/components/task-time-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/components/ui/cn";
import type { ClineChatActionResult, ForkClineChatMessageOptions } from "@/hooks/use-cline-chat-runtime-actions";
import type { ClineChatMessage } from "@/hooks/use-cline-chat-session";
import { useIsMobile } from "@/hooks/use-is-mobile";
import { useTaskSessionResurrect } from "@/hooks/use-task-session-resurrect";
import { useTaskViewTracking } from "@/hooks/use-task-view-tracking";
import { ResizableBottomPane } from "@/resize/resizable-bottom-pane";
import { ResizeHandle } from "@/resize/resize-handle";
import { useCardDetailLayout } from "@/resize/use-card-detail-layout";
import { useRatioResizeHandler } from "@/resize/use-ratio-resize-handler";
import { useResizeDrag } from "@/resize/use-resize-drag";
import { isNativeClineAgentSelected } from "@/runtime/native-agent";
import type {
	RuntimeAgentId,
	RuntimeClineReasoningEffort,
	RuntimeConfigResponse,
	RuntimeTaskSessionMode,
	RuntimeTaskSessionSummary,
	RuntimeWorkspaceChangesMode,
} from "@/runtime/types";
import { useRuntimeWorkspaceChanges } from "@/runtime/use-runtime-workspace-changes";
import { useTaskChatStream } from "@/stores/chat-message-store";
import { useTaskWorkspaceStateVersionValue } from "@/stores/workspace-metadata-store";
import { useTerminalThemeColors } from "@/terminal/theme-colors";
import { type BoardCard, type CardSelection, getTaskAutoReviewCancelButtonLabel } from "@/types";
import { useWindowEvent } from "@/utils/react-use";

// We still poll the open detail diff because line content can change without changing
// the overall file or line counts that drive the shared workspace metadata stream.
const DETAIL_DIFF_POLL_INTERVAL_MS = 1_000;

function isTypingTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) {
		return false;
	}
	return target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable;
}

function isEventInsideDialog(target: EventTarget | null): boolean {
	return target instanceof Element && target.closest("[role='dialog']") !== null;
}

function BottomTerminalSection({
	taskId,
	workspaceId,
	summary,
	onSummary,
	onClose,
	subtitle,
	terminalThemeColors,
	onConnectionReady,
	agentCommand,
	onSendAgentCommand,
	paneHeight,
	onPaneHeightChange,
	onCollapse,
	isExpanded,
	onToggleExpand,
}: {
	taskId: string;
	workspaceId: string | null;
	summary: RuntimeTaskSessionSummary | null;
	onSummary: (summary: RuntimeTaskSessionSummary) => void;
	onClose: () => void;
	subtitle?: string | null;
	terminalThemeColors: { surfaceRaised: string; textPrimary: string };
	onConnectionReady?: (taskId: string) => void;
	agentCommand?: string | null;
	onSendAgentCommand?: () => void;
	paneHeight?: number;
	onPaneHeightChange?: (height: number) => void;
	onCollapse?: () => void;
	isExpanded?: boolean;
	onToggleExpand?: () => void;
}): React.ReactElement {
	return (
		<ResizableBottomPane
			minHeight={200}
			initialHeight={paneHeight}
			onHeightChange={onPaneHeightChange}
			onCollapse={onCollapse}
			isExpanded={isExpanded}
		>
			<div className="flex min-w-0 flex-1 px-3">
				<AgentTerminalPanel
					taskId={taskId}
					workspaceId={workspaceId}
					summary={summary}
					onSummary={onSummary}
					showSessionToolbar={false}
					autoFocus
					onClose={onClose}
					minimalHeaderTitle="Terminal"
					minimalHeaderSubtitle={subtitle}
					panelBackgroundColor="var(--color-surface-1)"
					terminalBackgroundColor={terminalThemeColors.surfaceRaised}
					cursorColor={terminalThemeColors.textPrimary}
					onConnectionReady={onConnectionReady}
					agentCommand={agentCommand}
					onSendAgentCommand={onSendAgentCommand}
					isExpanded={isExpanded}
					onToggleExpand={onToggleExpand}
				/>
			</div>
		</ResizableBottomPane>
	);
}

type MobileTab = "chat" | "diff" | "files";

const MOBILE_TABS: { id: MobileTab; label: string; icon: React.ReactElement }[] = [
	{ id: "chat", label: "Chat", icon: <MessageSquare size={14} /> },
	{ id: "diff", label: "Diff", icon: <GitCompareArrows size={14} /> },
	{ id: "files", label: "Files", icon: <Files size={14} /> },
];

function MobileDetailTabBar({
	activeTab,
	onTabChange,
	showChanges,
	onShowChanges,
}: {
	activeTab: MobileTab;
	onTabChange: (tab: MobileTab) => void;
	showChanges: boolean;
	onShowChanges: () => void;
}): React.ReactElement {
	const tabs = showChanges ? MOBILE_TABS : MOBILE_TABS.filter((tab) => tab.id === "chat");
	return (
		<div className="flex items-center border-b border-border" style={{ minHeight: 36 }}>
			{tabs.map((tab) => (
				<button
					key={tab.id}
					type="button"
					className={cn(
						"relative flex flex-1 items-center justify-center gap-1.5 px-2 py-2 text-xs font-medium transition-colors",
						activeTab === tab.id ? "text-accent" : "text-text-secondary",
					)}
					onClick={() => onTabChange(tab.id)}
				>
					{tab.icon}
					{tab.label}
					{activeTab === tab.id ? <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-accent" /> : null}
				</button>
			))}
			{!showChanges ? (
				<button
					type="button"
					onClick={onShowChanges}
					aria-label="Show changes pane"
					className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-text-secondary hover:text-text-primary"
				>
					<GitCompareArrows size={14} />
					Changes
				</button>
			) : null}
		</div>
	);
}

export function CardDetailView({
	selection,
	currentProjectId,
	workspacePath,
	selectedAgentId = null,
	runtimeConfig = null,
	sessionSummary,
	taskSessions,
	onSessionSummary,
	onCardSelect,
	onTaskDragEnd,
	onCreateTask,
	onStartTask,
	onStartAllTasks,
	onClearTrash,
	editingTaskId,
	inlineTaskEditor,
	onEditTask,
	onSaveTaskTitle,
	onCommitTask,
	onOpenPrTask,
	onAgentCommitTask,
	onAgentOpenPrTask,
	onAgentFeatureTask,
	onMoveReviewCardToTrash,
	onRestoreTaskFromTrash,
	onCancelAutomaticTaskAction,
	commitTaskLoadingById,
	openPrTaskLoadingById,
	agentCommitTaskLoadingById,
	agentOpenPrTaskLoadingById,
	agentFeatureTaskLoadingById,
	moveToTrashLoadingById,
	onResurrectTaskSession,
	pendingTaskSessionById,
	onAddReviewComments,
	onSendReviewComments,
	onSendTaskPrompt,
	onSendClineChatMessage,
	onCancelClineChatTurn,
	onLoadClineChatMessages,
	onForkClineChatMessage,
	onPruneClineChatMessage,
	onSwitchClineChatProng,
	onMoveToTrash,
	isMoveToTrashLoading,
	gitHistoryPanel,
	onCloseGitHistory,
	bottomTerminalOpen,
	bottomTerminalTaskId,
	bottomTerminalSummary,
	bottomTerminalSubtitle,
	onBottomTerminalClose,
	onBottomTerminalCollapse,
	bottomTerminalPaneHeight,
	onBottomTerminalPaneHeightChange,
	onBottomTerminalConnectionReady,
	bottomTerminalAgentCommand,
	onBottomTerminalSendAgentCommand,
	isBottomTerminalExpanded,
	onBottomTerminalToggleExpand,
	isDocumentVisible = true,
	onClineSettingsSaved,
	onTaskClineSettingsChanged,
}: {
	selection: CardSelection;
	currentProjectId: string | null;
	workspacePath?: string | null;
	selectedAgentId?: RuntimeAgentId | null;
	runtimeConfig?: RuntimeConfigResponse | null;
	sessionSummary: RuntimeTaskSessionSummary | null;
	taskSessions: Record<string, RuntimeTaskSessionSummary>;
	onSessionSummary: (summary: RuntimeTaskSessionSummary) => void;
	onCardSelect: (taskId: string) => void;
	onTaskDragEnd: (result: DropResult) => void;
	onCreateTask?: () => void;
	onStartTask?: (taskId: string) => void;
	onStartAllTasks?: () => void;
	onClearTrash?: () => void;
	editingTaskId?: string | null;
	inlineTaskEditor?: ReactNode;
	onEditTask?: (card: BoardCard) => void;
	onSaveTaskTitle?: (taskId: string, title: string) => void;
	onCommitTask?: (taskId: string) => void;
	onOpenPrTask?: (taskId: string) => void;
	onAgentCommitTask?: (taskId: string) => void;
	onAgentOpenPrTask?: (taskId: string) => void;
	onAgentFeatureTask?: (taskId: string) => void;
	onMoveReviewCardToTrash?: (taskId: string) => void;
	onRestoreTaskFromTrash?: (taskId: string) => void;
	onCancelAutomaticTaskAction?: (taskId: string) => void;
	commitTaskLoadingById?: Record<string, boolean>;
	openPrTaskLoadingById?: Record<string, boolean>;
	agentCommitTaskLoadingById?: Record<string, boolean>;
	agentOpenPrTaskLoadingById?: Record<string, boolean>;
	agentFeatureTaskLoadingById?: Record<string, boolean>;
	moveToTrashLoadingById?: Record<string, boolean>;
	/** Reopen a task's agent session where the card is, after the runtime restarted under it. */
	onResurrectTaskSession?: (taskId: string) => Promise<boolean>;
	pendingTaskSessionById?: Record<string, boolean>;
	onAddReviewComments?: (taskId: string, text: string) => void;
	onSendReviewComments?: (taskId: string, text: string) => void;
	/** Types a prompt into a terminal agent session (action-row knowledge prompts). */
	onSendTaskPrompt?: (taskId: string, text: string) => Promise<void>;
	onSendClineChatMessage?: (
		taskId: string,
		text: string,
		options?: { mode?: RuntimeTaskSessionMode },
	) => Promise<ClineChatActionResult>;
	onCancelClineChatTurn?: (taskId: string) => Promise<{ ok: boolean; message?: string }>;
	onLoadClineChatMessages?: (taskId: string) => Promise<ClineChatMessage[] | null>;
	/** Branch the conversation at one of its user turns, keeping the branch it came from. */
	onForkClineChatMessage?: (taskId: string, options: ForkClineChatMessageOptions) => Promise<ClineChatActionResult>;
	/** Remove that turn and its tail; the panel confirms first. */
	onPruneClineChatMessage?: (taskId: string, messageId: string) => Promise<ClineChatActionResult>;
	onSwitchClineChatProng?: (taskId: string, prongId: string) => Promise<ClineChatActionResult>;
	onMoveToTrash: () => void;
	isMoveToTrashLoading?: boolean;
	gitHistoryPanel?: ReactNode;
	onCloseGitHistory?: () => void;
	bottomTerminalOpen: boolean;
	bottomTerminalTaskId: string | null;
	bottomTerminalSummary: RuntimeTaskSessionSummary | null;
	bottomTerminalSubtitle?: string | null;
	onBottomTerminalClose: () => void;
	onBottomTerminalCollapse?: () => void;
	bottomTerminalPaneHeight?: number;
	onBottomTerminalPaneHeightChange?: (height: number) => void;
	onBottomTerminalConnectionReady?: (taskId: string) => void;
	bottomTerminalAgentCommand?: string | null;
	onBottomTerminalSendAgentCommand?: () => void;
	isBottomTerminalExpanded?: boolean;
	onBottomTerminalToggleExpand?: () => void;
	isDocumentVisible?: boolean;
	onClineSettingsSaved?: () => void;
	onTaskClineSettingsChanged?: (settings: {
		providerId: string;
		modelId: string;
		reasoningEffort: RuntimeClineReasoningEffort | "";
	}) => void;
}): React.ReactElement {
	const isMobile = useIsMobile();
	const [mobileTab, setMobileTab] = useState<MobileTab>("chat");
	// The Done card's "Generate time tracking report" button: opens the dialog and generates at once.
	const [isDoneReportOpen, setIsDoneReportOpen] = useState(false);
	const terminalThemeColors = useTerminalThemeColors();
	const [selectedPath, setSelectedPath] = useState<string | null>(null);
	const [diffComments, setDiffComments] = useState<Map<string, DiffLineComment>>(new Map());
	const [diffMode, setDiffMode] = useState<RuntimeWorkspaceChangesMode>("working_copy");
	const [isDiffExpanded, setIsDiffExpanded] = useState(false);
	const {
		taskCardsPanelRatio,
		setTaskCardsPanelRatio,
		agentPanelRatio,
		setAgentPanelRatio,
		detailDiffFileTreeRatio,
		setDetailDiffFileTreeRatio,
		isChangesPaneHidden,
		setChangesPaneHidden,
	} = useCardDetailLayout({
		isDiffExpanded,
	});
	const { startDrag: startTaskCardsPanelResize } = useResizeDrag();
	const { startDrag: startAgentPanelResize } = useResizeDrag();
	const detailLayoutRef = useRef<HTMLDivElement | null>(null);
	const hasExplicitTaskClineSettings =
		selection.card.agentId === "cline" || selection.card.clineSettings !== undefined;
	const mainRowRef = useRef<HTMLDivElement | null>(null);
	const clineAgentChatPanelRef = useRef<ClineAgentChatPanelHandle | null>(null);

	const handleSeparatorMouseDown = useRatioResizeHandler(
		detailLayoutRef,
		taskCardsPanelRatio,
		setTaskCardsPanelRatio,
		startTaskCardsPanelResize,
	);
	const handleAgentDiffSeparatorMouseDown = useRatioResizeHandler(
		mainRowRef,
		agentPanelRatio,
		setAgentPanelRatio,
		startAgentPanelResize,
	);
	const taskWorkspaceStateVersion = useTaskWorkspaceStateVersionValue(selection.card.id);
	const lastTurnViewKey =
		diffMode === "last_turn"
			? [
					sessionSummary?.state ?? "none",
					sessionSummary?.latestTurnCheckpoint?.commit ?? "none",
					sessionSummary?.previousTurnCheckpoint?.commit ?? "none",
				].join(":")
			: null;
	const { changes: workspaceChanges, isRuntimeAvailable } = useRuntimeWorkspaceChanges({
		taskId: selection.card.id,
		workspaceId: currentProjectId,
		baseRef: selection.card.baseRef,
		mode: diffMode,
		stateVersion: taskWorkspaceStateVersion,
		pollIntervalMs:
			!isChangesPaneHidden && isDocumentVisible && !gitHistoryPanel && selection.column.id !== "trash"
				? DETAIL_DIFF_POLL_INTERVAL_MS
				: null,
		viewKey: lastTurnViewKey,
		clearOnViewTransition: true,
		enabled: !isChangesPaneHidden,
	});
	const runtimeFiles = workspaceChanges?.files ?? null;
	const isWorkspaceChangesPending = isRuntimeAvailable && workspaceChanges === null;
	const hasNoWorkspaceFileChanges =
		isRuntimeAvailable && workspaceChanges !== null && runtimeFiles !== null && runtimeFiles.length === 0;
	const emptyDiffTitle = diffMode === "last_turn" ? "No changes since last turn" : "No working changes";
	const taskCardsPanelPercent = `${(taskCardsPanelRatio * 100).toFixed(1)}%`;
	const detailContentPanelPercent = `${((1 - taskCardsPanelRatio) * 100).toFixed(1)}%`;
	const agentPanelPercent = `${(agentPanelRatio * 100).toFixed(1)}%`;
	const diffPanelPercent = `${((1 - agentPanelRatio) * 100).toFixed(1)}%`;
	// Only active task columns get the action row; backlog/trash cards have no worktree or session to act on.
	const showActionRow = selection.column.id === "review" || selection.column.id === "in_progress";
	const isTaskTerminalEnabled = selection.column.id === "in_progress" || selection.column.id === "review";
	const effectiveTaskAgentId = sessionSummary?.agentId ?? selection.card.agentId ?? selectedAgentId;
	const showClineAgentChatPanel = isNativeClineAgentSelected(effectiveTaskAgentId);
	// Focused time: the task's transcript viewer is on screen for this card. The hook lives here
	// because this is the component that knows the viewer is mounted (see the hook's header for
	// why window focus is not part of the condition).
	useTaskViewTracking({ workspaceId: currentProjectId, taskId: selection.card.id, enabled: true });
	const detailChatStream = useTaskChatStream(showClineAgentChatPanel ? selection.card.id : null);
	const availablePaths = useMemo(() => {
		if (!runtimeFiles || runtimeFiles.length === 0) {
			return [];
		}
		return runtimeFiles.map((file) => file.path);
	}, [runtimeFiles]);

	const handleSelectAdjacentCard = useCallback(
		(step: number) => {
			const cards = selection.column.cards;
			const currentIndex = cards.findIndex((card) => card.id === selection.card.id);
			if (currentIndex === -1) {
				return;
			}
			const nextIndex = (currentIndex + step + cards.length) % cards.length;
			const nextCard = cards[nextIndex];
			if (nextCard) {
				onCardSelect(nextCard.id);
			}
		},
		[onCardSelect, selection.card.id, selection.column.cards],
	);

	useHotkeys(
		"up,left",
		() => {
			handleSelectAdjacentCard(-1);
		},
		{
			ignoreEventWhen: (event) => isTypingTarget(event.target),
			preventDefault: true,
		},
		[handleSelectAdjacentCard],
	);

	useWindowEvent(
		"keydown",
		useCallback(
			(event: KeyboardEvent) => {
				if (event.key !== "Escape" || event.defaultPrevented || isEventInsideDialog(event.target)) {
					return;
				}
				if (gitHistoryPanel && onCloseGitHistory) {
					event.preventDefault();
					onCloseGitHistory();
					return;
				}
				if (isTypingTarget(event.target)) {
					return;
				}
				if (isDiffExpanded) {
					event.preventDefault();
					setIsDiffExpanded(false);
				}
			},
			[gitHistoryPanel, isDiffExpanded, onCloseGitHistory],
		),
	);

	useHotkeys(
		"down,right",
		() => {
			handleSelectAdjacentCard(1);
		},
		{
			ignoreEventWhen: (event) => isTypingTarget(event.target),
			preventDefault: true,
		},
		[handleSelectAdjacentCard],
	);

	useEffect(() => {
		if (isChangesPaneHidden) {
			return;
		}
		if (selectedPath && availablePaths.includes(selectedPath)) {
			return;
		}
		setSelectedPath(availablePaths[0] ?? null);
	}, [availablePaths, isChangesPaneHidden, selectedPath]);

	useEffect(() => {
		setDiffComments(new Map());
		setDiffMode("working_copy");
	}, [selection.card.id]);

	useEffect(() => {
		if (isChangesPaneHidden) {
			setMobileTab("chat");
		}
	}, [isChangesPaneHidden]);

	const handleToggleDiffExpand = useCallback(() => {
		if (!isDiffExpanded && bottomTerminalOpen) {
			onBottomTerminalClose();
		}
		setIsDiffExpanded((previous) => !previous);
	}, [bottomTerminalOpen, isDiffExpanded, onBottomTerminalClose]);

	const handleHideChangesPane = useCallback(() => {
		setIsDiffExpanded(false);
		setChangesPaneHidden(true);
	}, [setChangesPaneHidden]);

	const handleShowChangesPane = useCallback(() => {
		setChangesPaneHidden(false);
		setMobileTab("diff");
	}, [setChangesPaneHidden]);

	const handleAddDiffComments = useCallback(
		(formatted: string) => {
			if (showClineAgentChatPanel) {
				clineAgentChatPanelRef.current?.appendToDraft(formatted);
				setIsDiffExpanded(false);
				return;
			}
			onAddReviewComments?.(selection.card.id, formatted);
		},
		[onAddReviewComments, selection.card.id, showClineAgentChatPanel],
	);

	const handleSendDiffComments = useCallback(
		(formatted: string) => {
			if (showClineAgentChatPanel) {
				void clineAgentChatPanelRef.current?.sendText(formatted);
				setIsDiffExpanded(false);
				return;
			}
			onSendReviewComments?.(selection.card.id, formatted);
			setIsDiffExpanded(false);
		},
		[onSendReviewComments, selection.card.id, showClineAgentChatPanel],
	);

	// Native Cline chat sends action-row prompts through its own composer; terminal
	// agents need the prompt typed into the session instead.
	const handleSendAgentPrompt = useCallback(
		async (prompt: string): Promise<boolean> => {
			if (!onSendTaskPrompt) {
				return false;
			}
			await onSendTaskPrompt(selection.card.id, prompt);
			return true;
		},
		[onSendTaskPrompt, selection.card.id],
	);

	const showBottomTerminal = bottomTerminalOpen && !!bottomTerminalTaskId;

	// Selecting a card whose CLI agent died (a Kanban restart, a cleaned-up worktree) brings it back:
	// the terminal is relaunched in place, so it can be typed into again, and the card keeps its
	// column and transcript.
	//
	// The native Cline chat is deliberately excluded. It reopens its persisted session on the first
	// send, so a card whose turn already finished is waiting for *the user* — reopening it on
	// selection produced a session that no turn was ever dispatched onto, and the panel read that
	// as an agent that is working.
	useTaskSessionResurrect({
		taskId: selection.card.id,
		columnId: selection.column.id,
		resurrect: showClineAgentChatPanel ? undefined : onResurrectTaskSession,
	});

	const actionPromptTemplates = useMemo<TaskKnowledgePromptTemplates | null>(() => {
		if (!runtimeConfig) {
			return null;
		}
		return {
			projectMemoryPromptTemplate: runtimeConfig.projectMemoryPromptTemplate,
			clineRulesPromptTemplate: runtimeConfig.clineRulesPromptTemplate,
			projectMemoryPromptTemplateDefault: runtimeConfig.projectMemoryPromptTemplateDefault,
			clineRulesPromptTemplateDefault: runtimeConfig.clineRulesPromptTemplateDefault,
		};
	}, [runtimeConfig]);

	const agentChatPanel = showClineAgentChatPanel ? (
		<ClineAgentChatPanel
			ref={clineAgentChatPanelRef}
			taskId={selection.card.id}
			summary={sessionSummary}
			onOpenFeatureBranch={onAgentFeatureTask ? () => onAgentFeatureTask(selection.card.id) : undefined}
			isFeatureBranchLoading={agentFeatureTaskLoadingById?.[selection.card.id] ?? false}
			projectRepoPath={workspacePath ?? null}
			actionPromptTemplates={actionPromptTemplates}
			defaultMode="act"
			showComposerModeToggle={false}
			workspaceId={currentProjectId}
			runtimeConfig={runtimeConfig}
			taskClineSettings={selection.card.clineSettings}
			taskHasExplicitClineSettings={hasExplicitTaskClineSettings}
			onClineSettingsSaved={onClineSettingsSaved}
			onTaskClineSettingsChanged={onTaskClineSettingsChanged}
			onSendMessage={onSendClineChatMessage}
			onCancelTurn={onCancelClineChatTurn}
			onLoadMessages={onLoadClineChatMessages}
			onForkMessage={onForkClineChatMessage}
			onPruneMessage={onPruneClineChatMessage}
			onSwitchProng={onSwitchClineChatProng}
			incomingMessages={detailChatStream.messages}
			onCommit={onAgentCommitTask ? () => onAgentCommitTask(selection.card.id) : undefined}
			onOpenPr={onAgentOpenPrTask ? () => onAgentOpenPrTask(selection.card.id) : undefined}
			isCommitLoading={agentCommitTaskLoadingById?.[selection.card.id] ?? false}
			isOpenPrLoading={agentOpenPrTaskLoadingById?.[selection.card.id] ?? false}
			showActionRow={showActionRow}
			onMoveToTrash={onMoveToTrash}
			isMoveToTrashLoading={isMoveToTrashLoading}
			onCancelAutomaticAction={
				selection.card.autoReviewEnabled === true && onCancelAutomaticTaskAction
					? () => onCancelAutomaticTaskAction(selection.card.id)
					: undefined
			}
			cancelAutomaticActionLabel={
				selection.card.autoReviewEnabled === true
					? getTaskAutoReviewCancelButtonLabel(selection.card.autoReviewMode)
					: null
			}
		/>
	) : (
		<AgentTerminalPanel
			taskId={selection.card.id}
			workspaceId={currentProjectId}
			terminalEnabled={isTaskTerminalEnabled}
			summary={sessionSummary}
			onSummary={onSessionSummary}
			onOpenFeatureBranch={onAgentFeatureTask ? () => onAgentFeatureTask(selection.card.id) : undefined}
			isFeatureBranchLoading={agentFeatureTaskLoadingById?.[selection.card.id] ?? false}
			onCommit={onAgentCommitTask ? () => onAgentCommitTask(selection.card.id) : undefined}
			onOpenPr={onAgentOpenPrTask ? () => onAgentOpenPrTask(selection.card.id) : undefined}
			isCommitLoading={agentCommitTaskLoadingById?.[selection.card.id] ?? false}
			isOpenPrLoading={agentOpenPrTaskLoadingById?.[selection.card.id] ?? false}
			showSessionToolbar={false}
			autoFocus
			projectRepoPath={workspacePath ?? null}
			actionPromptTemplates={actionPromptTemplates}
			onSendPrompt={handleSendAgentPrompt}
			showActionRow={showActionRow}
			onMoveToTrash={onMoveToTrash}
			isMoveToTrashLoading={isMoveToTrashLoading}
			onCancelAutomaticAction={
				selection.card.autoReviewEnabled === true && onCancelAutomaticTaskAction
					? () => onCancelAutomaticTaskAction(selection.card.id)
					: undefined
			}
			cancelAutomaticActionLabel={
				selection.card.autoReviewEnabled === true
					? getTaskAutoReviewCancelButtonLabel(selection.card.autoReviewMode)
					: null
			}
			panelBackgroundColor="var(--color-surface-0)"
			terminalBackgroundColor={terminalThemeColors.surfacePrimary}
			cursorColor={terminalThemeColors.textPrimary}
		/>
	);

	if (isMobile) {
		return (
			<div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-0">
				<MobileDetailTabBar
					activeTab={mobileTab}
					onTabChange={setMobileTab}
					showChanges={!isChangesPaneHidden}
					onShowChanges={handleShowChangesPane}
				/>
				<div className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
					<div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
						{/* Chat panel */}
						<div
							className="min-h-0 min-w-0 flex-1 flex-col"
							style={{ display: mobileTab === "chat" ? "flex" : "none" }}
						>
							{agentChatPanel}
						</div>
						{/* Diff panel */}
						<div
							className="min-h-0 min-w-0 flex-1 flex-col"
							style={{ display: mobileTab === "diff" ? "flex" : "none" }}
						>
							<ChangesPane
								layout="mobile"
								onHide={handleHideChangesPane}
								isExpanded={false}
								onToggleExpand={handleToggleDiffExpand}
								mode={diffMode}
								onModeChange={setDiffMode}
								isRuntimeAvailable={isRuntimeAvailable}
								isPending={isWorkspaceChangesPending}
								hasNoChanges={hasNoWorkspaceFileChanges}
								emptyTitle={emptyDiffTitle}
								workspaceFiles={isRuntimeAvailable ? runtimeFiles : null}
								selectedPath={selectedPath}
								onSelectedPathChange={setSelectedPath}
								onAddToTerminal={
									onAddReviewComments || showClineAgentChatPanel ? handleAddDiffComments : undefined
								}
								onSendToTerminal={
									onSendReviewComments || showClineAgentChatPanel ? handleSendDiffComments : undefined
								}
								comments={diffComments}
								onCommentsChange={setDiffComments}
								fileTreeRatio={detailDiffFileTreeRatio}
								onFileTreeRatioChange={setDetailDiffFileTreeRatio}
							/>
						</div>
						{/* Files panel */}
						<div
							className="min-h-0 min-w-0 flex-1 flex-col"
							style={{ display: mobileTab === "files" ? "flex" : "none" }}
						>
							<FileTreePanel
								workspaceFiles={isRuntimeAvailable ? runtimeFiles : null}
								selectedPath={selectedPath}
								onSelectPath={(path: string) => {
									setSelectedPath(path);
									setMobileTab("diff");
								}}
								panelFlex="1 1 0"
							/>
						</div>
					</div>
					{/* Terminal panel — bottom overlay */}
					{showBottomTerminal ? (
						<div className="absolute bottom-0 left-0 right-0 z-20">
							<BottomTerminalSection
								taskId={bottomTerminalTaskId}
								workspaceId={currentProjectId}
								summary={bottomTerminalSummary}
								onSummary={onSessionSummary}
								onClose={onBottomTerminalClose}
								subtitle={bottomTerminalSubtitle}
								terminalThemeColors={terminalThemeColors}
								onConnectionReady={onBottomTerminalConnectionReady}
								agentCommand={bottomTerminalAgentCommand}
								onSendAgentCommand={onBottomTerminalSendAgentCommand}
								paneHeight={bottomTerminalPaneHeight}
								onPaneHeightChange={onBottomTerminalPaneHeightChange}
								onCollapse={onBottomTerminalCollapse}
								isExpanded={isBottomTerminalExpanded}
								onToggleExpand={onBottomTerminalToggleExpand}
							/>
						</div>
					) : null}
				</div>
			</div>
		);
	}

	return (
		<div ref={detailLayoutRef} className="flex min-h-0 flex-1 overflow-hidden bg-surface-0">
			{!isDiffExpanded ? (
				<>
					<div className="flex min-h-0 min-w-0 flex-col" style={{ width: taskCardsPanelPercent }}>
						{selection.column.id === "trash" ? (
							<DoneCardActions
								onRestore={onRestoreTaskFromTrash ? () => onRestoreTaskFromTrash(selection.card.id) : undefined}
								onGenerateReport={() => setIsDoneReportOpen(true)}
							/>
						) : null}
						{selection.column.id === "trash" ? (
							<TaskTimeDialog
								open={isDoneReportOpen}
								onOpenChange={setIsDoneReportOpen}
								taskId={selection.card.id}
								workspaceId={currentProjectId}
								autoGenerate
							/>
						) : null}
						<TaskTimeSection
							taskId={selection.card.id}
							workspaceId={currentProjectId}
							enabled={isRuntimeAvailable}
						/>
						<LinkedCheckoutsSection
							taskId={selection.card.id}
							workspaceId={currentProjectId}
							enabled={isRuntimeAvailable && isTaskTerminalEnabled}
						/>
						<ColumnContextPanel
							selection={selection}
							workspacePath={workspacePath}
							onCardSelect={onCardSelect}
							taskSessions={taskSessions}
							onTaskDragEnd={onTaskDragEnd}
							onCreateTask={onCreateTask}
							onStartTask={onStartTask}
							onStartAllTasks={onStartAllTasks}
							onClearTrash={onClearTrash}
							editingTaskId={editingTaskId}
							inlineTaskEditor={inlineTaskEditor}
							onEditTask={onEditTask}
							onSaveTaskTitle={onSaveTaskTitle}
							onCommitTask={onCommitTask}
							onOpenPrTask={onOpenPrTask}
							onMoveToTrashTask={onMoveReviewCardToTrash}
							onRestoreFromTrashTask={onRestoreTaskFromTrash}
							commitTaskLoadingById={commitTaskLoadingById}
							openPrTaskLoadingById={openPrTaskLoadingById}
							moveToTrashLoadingById={moveToTrashLoadingById}
							pendingTaskSessionById={pendingTaskSessionById}
							panelWidth="100%"
							defaultClineModelId={runtimeConfig?.clineProviderSettings?.modelId ?? null}
						/>
					</div>
					<ResizeHandle
						orientation="vertical"
						ariaLabel="Resize task cards and detail panels"
						onMouseDown={handleSeparatorMouseDown}
						className="z-10"
					/>
				</>
			) : null}
			<div
				className="flex min-h-0 min-w-0 flex-col overflow-hidden"
				style={{ width: isDiffExpanded ? "100%" : detailContentPanelPercent }}
			>
				{gitHistoryPanel ? (
					<div className="flex min-h-0 flex-1 overflow-hidden">{gitHistoryPanel}</div>
				) : (
					<>
						<div ref={mainRowRef} className="relative flex min-h-0 flex-1 overflow-hidden">
							{isChangesPaneHidden ? (
								<div className="pointer-events-none absolute right-2 top-2 z-30">
									<Button
										variant="floating"
										size="sm"
										icon={<PanelRightOpen size={16} />}
										onClick={handleShowChangesPane}
										title="Show changes pane"
										aria-label="Show changes pane"
										className="pointer-events-auto"
									/>
								</div>
							) : null}
							<div
								className="min-h-0 min-w-0"
								style={{
									display: isDiffExpanded ? "none" : "flex",
									...(isChangesPaneHidden ? { flex: "1 1 0" } : { width: agentPanelPercent }),
								}}
							>
								{agentChatPanel}
							</div>
							{!isDiffExpanded && !isChangesPaneHidden ? (
								<ResizeHandle
									orientation="vertical"
									ariaLabel="Resize agent and diff panels"
									onMouseDown={handleAgentDiffSeparatorMouseDown}
									className="z-10"
								/>
							) : null}
							{!isChangesPaneHidden ? (
								<div
									className="flex min-h-0 min-w-0 flex-col"
									style={{ width: isDiffExpanded ? "100%" : diffPanelPercent }}
								>
									<ChangesPane
										layout="desktop"
										onHide={handleHideChangesPane}
										isExpanded={isDiffExpanded}
										onToggleExpand={handleToggleDiffExpand}
										mode={diffMode}
										onModeChange={setDiffMode}
										isRuntimeAvailable={isRuntimeAvailable}
										isPending={isWorkspaceChangesPending}
										hasNoChanges={hasNoWorkspaceFileChanges}
										emptyTitle={emptyDiffTitle}
										workspaceFiles={isRuntimeAvailable ? runtimeFiles : null}
										selectedPath={selectedPath}
										onSelectedPathChange={setSelectedPath}
										onAddToTerminal={
											onAddReviewComments || showClineAgentChatPanel ? handleAddDiffComments : undefined
										}
										onSendToTerminal={
											onSendReviewComments || showClineAgentChatPanel ? handleSendDiffComments : undefined
										}
										comments={diffComments}
										onCommentsChange={setDiffComments}
										fileTreeRatio={detailDiffFileTreeRatio}
										onFileTreeRatioChange={setDetailDiffFileTreeRatio}
									/>
								</div>
							) : null}
						</div>
						{bottomTerminalOpen && bottomTerminalTaskId ? (
							<BottomTerminalSection
								taskId={bottomTerminalTaskId}
								workspaceId={currentProjectId}
								summary={bottomTerminalSummary}
								onSummary={onSessionSummary}
								onClose={onBottomTerminalClose}
								subtitle={bottomTerminalSubtitle}
								terminalThemeColors={terminalThemeColors}
								onConnectionReady={onBottomTerminalConnectionReady}
								agentCommand={bottomTerminalAgentCommand}
								onSendAgentCommand={onBottomTerminalSendAgentCommand}
								paneHeight={bottomTerminalPaneHeight}
								onPaneHeightChange={onBottomTerminalPaneHeightChange}
								onCollapse={onBottomTerminalCollapse}
								isExpanded={isBottomTerminalExpanded}
								onToggleExpand={onBottomTerminalToggleExpand}
							/>
						) : null}
					</>
				)}
			</div>
		</div>
	);
}
