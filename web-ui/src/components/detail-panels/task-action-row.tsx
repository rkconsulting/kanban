// Shared action row rendered under the agent composer.
// Every action stays visible at all times; actions are only disabled when their
// handler is unavailable or the action is already in flight. Each button is a
// flex-grow item, so the buttons divide the row's leftover width equally and the
// row is always fully occupied.
import type { ReactElement, ReactNode } from "react";

import {
	TASK_KNOWLEDGE_ACTION_LABELS,
	type TaskKnowledgeAction,
	type TaskKnowledgePromptTemplates,
} from "@/agent-actions/task-knowledge-prompts";
import { Button, type ButtonVariant } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Tooltip } from "@/components/ui/tooltip";
import { TASK_FEATURE_BRANCH_ACTION_LABEL, TASK_GIT_ACTION_LABELS } from "@/git-actions/task-git-action-labels";
import { type TaskKnowledgePromptTransport, useTaskKnowledgeAction } from "@/hooks/use-task-knowledge-action";

// Equal grow + content basis: every button keeps its natural width and then claims
// an equal share of the remaining space.
const TASK_ACTION_ROW_ITEM_CLASS = "flex grow basis-auto";

export interface TaskActionRowProps {
	/** Main repo root; used to build the project-memory prompt path. */
	projectRepoPath?: string | null;
	/** Editable action prompt templates from the runtime config. */
	promptTemplates?: TaskKnowledgePromptTemplates | null;
	onCommit?: () => void;
	/** Land the task's work on its own new feature branch instead of the base ref. */
	onOpenFeatureBranch?: () => void;
	onOpenPr?: () => void;
	isCommitLoading?: boolean;
	isOpenPrLoading?: boolean;
	isFeatureBranchLoading?: boolean;
	/** Transport for agent prompts on surfaces without a chat composer (terminals). */
	onSendPrompt?: TaskKnowledgePromptTransport;
	/**
	 * True while the agent owns the turn, mirroring the chat composer's send/pause button.
	 * Prompt actions grey out; Move Card To Done and the automatic-action cancel stay
	 * usable because they stop work instead of queuing a turn.
	 */
	promptActionsDisabled?: boolean;
	onMoveToTrash?: () => void;
	isMoveToTrashLoading?: boolean;
	onCancelAutomaticAction?: () => void;
	cancelAutomaticActionLabel?: string | null;
}

function ActionButton({
	label,
	tooltip,
	variant = "default",
	onClick,
	disabled,
	isLoading,
}: {
	label: string;
	tooltip: string;
	variant?: ButtonVariant;
	onClick?: () => void;
	disabled: boolean;
	isLoading: boolean;
}): ReactElement {
	return (
		<Tooltip content={tooltip}>
			<span className={`${TASK_ACTION_ROW_ITEM_CLASS} min-w-0`}>
				<Button
					variant={variant}
					size="sm"
					fill
					onClick={onClick}
					disabled={disabled}
					className="whitespace-nowrap"
				>
					{isLoading ? <Spinner size={12} /> : label}
				</Button>
			</span>
		</Tooltip>
	);
}

export function TaskActionRow({
	projectRepoPath = null,
	promptTemplates = null,
	onCommit,
	onOpenFeatureBranch,
	onOpenPr,
	isCommitLoading = false,
	isOpenPrLoading = false,
	isFeatureBranchLoading = false,
	onSendPrompt,
	promptActionsDisabled = false,
	onMoveToTrash,
	isMoveToTrashLoading = false,
	onCancelAutomaticAction,
	cancelAutomaticActionLabel,
}: TaskActionRowProps): ReactElement {
	const knowledgeAction = useTaskKnowledgeAction({
		repoPath: projectRepoPath,
		templates: promptTemplates,
		sendPrompt: onSendPrompt,
	});
	const isGitActionLoading = isCommitLoading || isOpenPrLoading;
	const showCancelAutomaticAction = Boolean(cancelAutomaticActionLabel && onCancelAutomaticAction);
	const busyTooltip = "The agent is taking its turn. Pause it in the composer first, then send this prompt.";
	const withBusyTooltip = (tooltip: string): string => (promptActionsDisabled ? busyTooltip : tooltip);

	const knowledgeButton = (action: TaskKnowledgeAction, tooltip: string): ReactNode => (
		<ActionButton
			key={action}
			label={TASK_KNOWLEDGE_ACTION_LABELS[action]}
			tooltip={tooltip}
			onClick={() => {
				knowledgeAction.sendKnowledgeAction(action);
			}}
			disabled={!knowledgeAction.canSend || knowledgeAction.isSending || promptActionsDisabled}
			isLoading={knowledgeAction.pendingAction === action}
		/>
	);

	return (
		<div className="flex min-w-0 flex-wrap items-stretch gap-2 px-2 pb-3">
			<ActionButton
				label={TASK_GIT_ACTION_LABELS.commit}
				tooltip={withBusyTooltip(
					"Ask this task's agent to commit its work and push that commit to the base branch. Use it any time, including after committing from the CLI.",
				)}
				variant="primary"
				onClick={onCommit}
				disabled={!onCommit || isGitActionLoading || promptActionsDisabled}
				isLoading={isCommitLoading}
			/>
			<ActionButton
				label={TASK_FEATURE_BRANCH_ACTION_LABEL}
				tooltip={withBusyTooltip(
					"Ask this task's agent to land this work on a NEW feature branch instead of the base branch: it pushes that branch, documents the feature, and keeps your fork's customisation record current.",
				)}
				variant="accent"
				onClick={onOpenFeatureBranch}
				disabled={!onOpenFeatureBranch || isFeatureBranchLoading || promptActionsDisabled}
				isLoading={isFeatureBranchLoading}
			/>
			<ActionButton
				label={TASK_GIT_ACTION_LABELS.pr}
				tooltip={withBusyTooltip("Send the open-pull-request prompt to this task's agent.")}
				variant="primary"
				onClick={onOpenPr}
				disabled={!onOpenPr || isGitActionLoading || promptActionsDisabled}
				isLoading={isOpenPrLoading}
			/>
			{knowledgeButton(
				"project_memory",
				withBusyTooltip("Ask the agent to add durable project knowledge from this task to .kanban/memory.md"),
			)}
			{knowledgeButton(
				"cline_rules",
				withBusyTooltip("Ask the agent to capture a reusable lesson from this task in .clinerules"),
			)}
			{showCancelAutomaticAction ? (
				<span className={`${TASK_ACTION_ROW_ITEM_CLASS} min-w-0`}>
					<Button variant="default" size="sm" fill onClick={onCancelAutomaticAction} className="whitespace-nowrap">
						{cancelAutomaticActionLabel}
					</Button>
				</span>
			) : null}
			<ActionButton
				label="Move Card To Done"
				tooltip="Move this card to Done and clean up its worktree."
				variant="danger"
				onClick={onMoveToTrash}
				disabled={!onMoveToTrash || isMoveToTrashLoading}
				isLoading={isMoveToTrashLoading}
			/>
		</div>
	);
}
