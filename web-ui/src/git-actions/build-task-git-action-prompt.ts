import {
	interpolateActionPromptTemplate,
	type PromptTemplateVariable,
	resolveActionPromptTemplate,
} from "@/prompts/action-prompt-template";
import type { RuntimeTaskAutoReviewMode, RuntimeTaskWorkspaceInfoResponse } from "@/runtime/types";

export type TaskGitAction = Extract<RuntimeTaskAutoReviewMode, "commit" | "pr">;

type TaskGitPromptVariable = PromptTemplateVariable;

export const TASK_GIT_BASE_REF_PROMPT_VARIABLE: TaskGitPromptVariable = {
	key: "base_ref",
	token: "{{base_ref}}",
	description: "the branch this task worktree was created from",
};

export interface TaskGitPromptTemplates {
	commitPromptTemplate?: string | null;
	openPrPromptTemplate?: string | null;
	commitPromptTemplateDefault?: string | null;
	openPrPromptTemplateDefault?: string | null;
}

interface BuildTaskGitActionPromptInput {
	action: TaskGitAction;
	workspaceInfo: RuntimeTaskWorkspaceInfoResponse;
	templates?: TaskGitPromptTemplates | null;
}

function resolveTemplate(action: TaskGitAction, templates?: TaskGitPromptTemplates | null): string {
	if (action === "commit") {
		return resolveActionPromptTemplate({
			customTemplate: templates?.commitPromptTemplate,
			defaultTemplate: templates?.commitPromptTemplateDefault,
			fallbackTemplate: "Handle this commit action using the provided git context.",
		});
	}
	return resolveActionPromptTemplate({
		customTemplate: templates?.openPrPromptTemplate,
		defaultTemplate: templates?.openPrPromptTemplateDefault,
		fallbackTemplate: "Handle this pull request action using the provided git context.",
	});
}

export function buildTaskGitActionPrompt(input: BuildTaskGitActionPromptInput): string {
	return interpolateActionPromptTemplate(resolveTemplate(input.action, input.templates), {
		[TASK_GIT_BASE_REF_PROMPT_VARIABLE.key]: input.workspaceInfo.baseRef,
	});
}
