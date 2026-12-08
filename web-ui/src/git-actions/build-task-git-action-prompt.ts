import {
	interpolateActionPromptTemplate,
	type PromptTemplateVariable,
	resolveActionPromptTemplate,
} from "@/prompts/action-prompt-template";
import type { RuntimeTaskAutoReviewMode, RuntimeTaskWorkspaceInfoResponse } from "@/runtime/types";

export type TaskGitAction = Extract<RuntimeTaskAutoReviewMode, "commit" | "pr">;

/**
 * Every action-row prompt that lands work. `commit` moves the task's base ref, `feature` lands the
 * same work on a branch of its own and leaves the base ref alone, and `pr` opens a pull request.
 */
export type TaskLandingAction = TaskGitAction | "feature";

type TaskGitPromptVariable = PromptTemplateVariable;

export const TASK_GIT_BASE_REF_PROMPT_VARIABLE: TaskGitPromptVariable = {
	key: "base_ref",
	token: "{{base_ref}}",
	description: "the branch this task worktree was created from",
};

export interface TaskGitPromptTemplates {
	commitPromptTemplate?: string | null;
	openPrPromptTemplate?: string | null;
	featurePromptTemplate?: string | null;
	commitPromptTemplateDefault?: string | null;
	openPrPromptTemplateDefault?: string | null;
	featurePromptTemplateDefault?: string | null;
}

interface BuildTaskGitActionPromptInput {
	action: TaskLandingAction;
	workspaceInfo: RuntimeTaskWorkspaceInfoResponse;
	templates?: TaskGitPromptTemplates | null;
}

function resolveTemplate(action: TaskLandingAction, templates?: TaskGitPromptTemplates | null): string {
	if (action === "commit") {
		return resolveActionPromptTemplate({
			customTemplate: templates?.commitPromptTemplate,
			defaultTemplate: templates?.commitPromptTemplateDefault,
			fallbackTemplate: "Handle this commit action using the provided git context.",
		});
	}
	if (action === "feature") {
		return resolveActionPromptTemplate({
			customTemplate: templates?.featurePromptTemplate,
			defaultTemplate: templates?.featurePromptTemplateDefault,
			fallbackTemplate: "Land this work on a new feature branch instead of the base branch.",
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
