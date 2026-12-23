// Builds the view model for the native Cline chat panel.
// Keep panel-specific UI state here so the panel component can stay mostly
// declarative and shared across detail and sidebar surfaces.
import { useCallback, useEffect, useRef, useState } from "react";

import { type ClineChatMessageActions, useClineChatMessageActions } from "@/hooks/use-cline-chat-message-actions";
import type { ClineChatActionResult, ForkClineChatMessageOptions } from "@/hooks/use-cline-chat-runtime-actions";
import { type ClineChatMessage, useClineChatSession } from "@/hooks/use-cline-chat-session";
import { useStableLoading } from "@/hooks/use-stable-loading";
import type { RuntimeTaskImage, RuntimeTaskSessionMode, RuntimeTaskSessionSummary } from "@/runtime/types";
import { clearComposerDraft, readComposerDraft, writeComposerDraft } from "@/storage/composer-draft-store";
import { type AgentActivityStatus, resolveAgentActivityStatus } from "@/utils/agent-activity-status";
import { useDebouncedEffect, useUnmount } from "@/utils/react-use";
import { resolveContinueTurnPrompt } from "@/utils/task-session-continue";

const COMPOSER_DRAFT_PERSIST_DEBOUNCE_MS = 250;

interface UseClineChatPanelControllerInput {
	taskId: string;
	/** Project the task belongs to; scopes the transcript cache and its invalidation. */
	projectId?: string | null;
	/**
	 * Storage scope for the unsent draft, e.g. `${workspaceId}:${taskId}`. Defaults to the taskId.
	 * Scoping per task stops a draft bleeding into the next card and lets it survive a reload.
	 */
	draftScope?: string;
	summary: RuntimeTaskSessionSummary | null;
	onSendMessage?: (
		taskId: string,
		text: string,
		options?: { mode?: RuntimeTaskSessionMode; images?: RuntimeTaskImage[] },
	) => Promise<ClineChatActionResult>;
	onCancelTurn?: (taskId: string) => Promise<{ ok: boolean; message?: string }>;
	onLoadMessages?: (taskId: string) => Promise<ClineChatMessage[] | null>;
	incomingMessages?: ClineChatMessage[] | null;
	incomingMessage?: ClineChatMessage | null;
	/** Branch the conversation at one of its user turns, keeping the branch it came from. */
	onForkMessage?: (taskId: string, options: ForkClineChatMessageOptions) => Promise<ClineChatActionResult>;
	/** Remove that turn and its tail. Destructive, and confirmed in the panel. */
	onPruneMessage?: (taskId: string, messageId: string) => Promise<ClineChatActionResult>;
	onSwitchProng?: (taskId: string, prongId: string) => Promise<ClineChatActionResult>;
	onCommit?: () => void;
	onOpenPr?: () => void;
	onMoveToTrash?: () => void;
	onCancelAutomaticAction?: () => void;
	cancelAutomaticActionLabel?: string | null;
	showActionRow?: boolean;
}

interface UseClineChatPanelControllerResult {
	draft: string;
	setDraft: (draft: string) => void;
	messages: ClineChatMessage[];
	error: string | null;
	isSending: boolean;
	isCanceling: boolean;
	canSend: boolean;
	canCancel: boolean;
	/**
	 * Prompt the composer's Continue button sends, or `null` when the last turn left nothing to
	 * continue. The affordance and its text travel together, so they cannot disagree.
	 */
	continuePrompt: string | null;
	/** True while the empty transcript should render its loading placeholder (debounced). */
	isLoadingTranscript: boolean;
	/**
	 * The footer line's content, or `null` when the agent is not doing anything. Presence *is*
	 * visibility, so the label and the decision to show a line cannot disagree.
	 */
	agentActivity: AgentActivityStatus | null;
	showActionRow: boolean;
	showCancelAutomaticAction: boolean;
	/** Fork/prune affordances and their dialogs, plus the branch switcher's view of the prongs. */
	messageActions: ClineChatMessageActions;
	handleSendText: (text: string, mode?: RuntimeTaskSessionMode, images?: RuntimeTaskImage[]) => Promise<boolean>;
	handleSendDraft: (mode?: RuntimeTaskSessionMode, images?: RuntimeTaskImage[]) => Promise<boolean>;
	handleCancelTurn: () => void;
}

export function useClineChatPanelController({
	taskId,
	projectId = null,
	draftScope: draftScopeInput,
	summary,
	onSendMessage,
	onCancelTurn,
	onLoadMessages,
	incomingMessages = null,
	incomingMessage = null,
	onForkMessage,
	onPruneMessage,
	onSwitchProng,
	onCommit,
	onOpenPr,
	onMoveToTrash,
	onCancelAutomaticAction,
	cancelAutomaticActionLabel,
	showActionRow: showActionRowRequested = false,
}: UseClineChatPanelControllerInput): UseClineChatPanelControllerResult {
	const draftScope = draftScopeInput ?? taskId;
	// The draft is restored from storage on mount and whenever the scope (task) changes, so a
	// reconnect that unmounts the app, a tab discard, or a reload cannot lose it.
	const [draft, setDraft] = useState(() => readComposerDraft(draftScope));
	const draftScopeRef = useRef(draftScope);
	const latestDraftRef = useRef(draft);
	latestDraftRef.current = draft;

	useEffect(() => {
		const previousScope = draftScopeRef.current;
		if (previousScope === draftScope) {
			return;
		}
		// Persist the outgoing scope before swapping, then load the new scope's draft — the debounced
		// write may not have flushed before the switch.
		writeComposerDraft(previousScope, latestDraftRef.current);
		draftScopeRef.current = draftScope;
		setDraft(readComposerDraft(draftScope));
	}, [draftScope]);

	useDebouncedEffect(
		() => {
			writeComposerDraft(draftScope, draft);
		},
		COMPOSER_DRAFT_PERSIST_DEBOUNCE_MS,
		[draft, draftScope],
	);

	// A disconnect unmounts the tree, so flush the last (<debounce) keystrokes on the way out.
	useUnmount(() => {
		writeComposerDraft(draftScopeRef.current, latestDraftRef.current);
	});

	const {
		messages,
		isSending,
		isDispatching,
		isCanceling,
		isLoadingHistory,
		error,
		sendMessage,
		cancelTurn,
		reloadChat,
	} = useClineChatSession({
		taskId,
		projectId,
		// A cached transcript that was written before this stamp is refreshed in the background: the
		// stamp moves whenever a turn touches the task, which is exactly when history changed.
		historyUpdatedAt: summary?.updatedAt ?? null,
		onSendMessage,
		onCancelTurn,
		onLoadMessages,
		incomingMessages,
		incomingMessage,
	});
	// Only cover an empty transcript: an early streamed message can arrive before history, and the
	// real message content should never hide behind the loader. Debounced so a fast load never
	// flashes it (see useStableLoading).
	const isLoadingTranscript = useStableLoading(isLoadingHistory && messages.length === 0);
	const canSend = Boolean(onSendMessage) && !isSending && !isCanceling;
	const canCancel = Boolean(onCancelTurn) && summary?.state === "running" && !isCanceling;
	// Continue is offered only for a task whose last turn ended without the agent finishing (a
	// Pause, a restart, a failure, a deliberate stop), and only once there is a transcript to
	// continue — a fresh or `/clear`ed session also reports `idle` with an empty one.
	const continuePrompt = canSend ? resolveContinueTurnPrompt(summary, messages.length > 0) : null;
	// A turn being started is progress too: on a cold thread the composer hands the message over
	// and the runtime spends seconds rebuilding the worktree before the agent has anything to say,
	// which is why the resolver is also given the in-flight send.
	const agentActivity = resolveAgentActivityStatus(summary, { isDispatching });
	// The action row is never hidden because a task happens to look clean: a commit or
	// PR can also have been produced from the CLI, so the user decides when to fire.
	const showActionRow = showActionRowRequested && Boolean(onCommit || onOpenPr || onMoveToTrash || onSendMessage);
	const showCancelAutomaticAction = Boolean(cancelAutomaticActionLabel && onCancelAutomaticAction);
	// Opening, cutting or switching a branch all replace the conversation, and none of them may
	// happen while the agent owns the turn (they share one worktree and one live session).
	const messageActions = useClineChatMessageActions({
		taskId,
		summary,
		messages,
		isBusy: summary?.state === "running" || isDispatching,
		reloadChat,
		onForkMessage,
		onPruneMessage,
		onSwitchProng,
	});

	const handleSendText = useCallback(
		async (text: string, mode?: RuntimeTaskSessionMode, images?: RuntimeTaskImage[]): Promise<boolean> => {
			return sendMessage(
				text,
				mode || images?.length
					? {
							...(mode ? { mode } : {}),
							...(images?.length ? { images } : {}),
						}
					: undefined,
			);
		},
		[sendMessage],
	);

	const handleSendDraft = useCallback(
		async (mode?: RuntimeTaskSessionMode, images?: RuntimeTaskImage[]): Promise<boolean> => {
			const pendingDraft = draft;
			// Hand the text over before asking the runtime to accept it. The transcript already shows
			// the turn (the send inserts an optimistic bubble synchronously), so leaving the same
			// text in the box for a multi-second cold start reads as a frozen composer.
			setDraft("");
			clearComposerDraft(draftScope);
			const sent = await handleSendText(pendingDraft, mode, images);
			if (!sent) {
				// Nothing reached the runtime: give the text back instead of swallowing it. A draft the
				// user started typing meanwhile wins over the restore.
				setDraft((current) => (current.length > 0 ? current : pendingDraft));
			}
			return sent;
		},
		[draft, draftScope, handleSendText],
	);

	const handleCancelTurn = useCallback(() => {
		void cancelTurn();
	}, [cancelTurn]);

	return {
		draft,
		setDraft,
		messages,
		error,
		isSending,
		isCanceling,
		canSend,
		canCancel,
		continuePrompt,
		isLoadingTranscript,
		agentActivity,
		showActionRow,
		showCancelAutomaticAction,
		messageActions,
		handleSendText,
		handleSendDraft,
		handleCancelTurn,
	};
}
