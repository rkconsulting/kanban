// The commit / PR instruction a card's auto-review sends to its agent.
//
// The browser builds the same text for a click on the action row (`web-ui/src/git-actions`).
// The runtime needs it too, because auto-review fires it without any browser being open on the
// project, so the template and its `{{token}}` substitution live here and the settings UI keeps
// editing the one template both read.
import type { RuntimeConfigState } from "../config/runtime-config";
import type { RuntimeTaskAutoReviewMode } from "../core/api-contract";

export type TaskGitActionPromptMode = Extract<RuntimeTaskAutoReviewMode, "commit" | "pr">;

const FALLBACK_TEMPLATES: Record<TaskGitActionPromptMode, string> = {
	commit: "Handle this commit action using the provided git context.",
	pr: "Handle this pull request action using the provided git context.",
};

function interpolatePromptTemplate(template: string, values: Record<string, string>): string {
	let result = template;
	for (const [key, value] of Object.entries(values)) {
		result = result.replaceAll(`{{${key}}}`, value);
	}
	return result;
}

/** Effective template: the user's override, else the shipped default, else a bare fallback. */
function resolvePromptTemplate(mode: TaskGitActionPromptMode, config: RuntimeConfigState | null): string {
	const custom = mode === "commit" ? config?.commitPromptTemplate : config?.openPrPromptTemplate;
	const trimmed = custom?.trim();
	return trimmed && trimmed.length > 0 ? trimmed : FALLBACK_TEMPLATES[mode];
}

export function buildTaskGitActionPrompt(input: {
	mode: TaskGitActionPromptMode;
	baseRef: string;
	config: RuntimeConfigState | null;
}): string {
	return interpolatePromptTemplate(resolvePromptTemplate(input.mode, input.config), {
		base_ref: input.baseRef,
	});
}
