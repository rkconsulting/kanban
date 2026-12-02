// Shared state for the action-row prompt buttons that ask the agent to capture
// learnings (project memory, .clinerules). The transport is injected so the same
// hook works for the native Cline chat and for CLI agent terminals.
import { useCallback, useState } from "react";

import {
	buildTaskKnowledgePrompt,
	type TaskKnowledgeAction,
	type TaskKnowledgePromptTemplates,
} from "@/agent-actions/task-knowledge-prompts";

export type TaskKnowledgePromptTransport = (prompt: string) => Promise<boolean>;

interface UseTaskKnowledgeActionInput {
	repoPath?: string | null;
	templates?: TaskKnowledgePromptTemplates | null;
	sendPrompt?: TaskKnowledgePromptTransport;
}

interface UseTaskKnowledgeActionResult {
	pendingAction: TaskKnowledgeAction | null;
	isSending: boolean;
	canSend: boolean;
	sendKnowledgeAction: (action: TaskKnowledgeAction) => void;
}

export function useTaskKnowledgeAction({
	repoPath = null,
	templates = null,
	sendPrompt,
}: UseTaskKnowledgeActionInput): UseTaskKnowledgeActionResult {
	const [pendingAction, setPendingAction] = useState<TaskKnowledgeAction | null>(null);
	const canSend = Boolean(sendPrompt);
	const isSending = pendingAction !== null;

	const sendKnowledgeAction = useCallback(
		(action: TaskKnowledgeAction) => {
			if (!sendPrompt || pendingAction !== null) {
				return;
			}
			setPendingAction(action);
			void sendPrompt(buildTaskKnowledgePrompt({ action, repoPath, templates }))
				.catch(() => false)
				.finally(() => {
					setPendingAction(null);
				});
		},
		[pendingAction, repoPath, sendPrompt, templates],
	);

	return {
		pendingAction,
		isSending,
		canSend,
		sendKnowledgeAction,
	};
}
