// Prompt for the agent-assisted branch reconciliation hand-off.
//
// Kanban has already created a scratch worktree and started the rebase, so this
// prompt only asks the agent to resolve the conflicts there. It names the scratch
// path explicitly and forbids every other checkout, which is what makes it safe to
// hand to any agent session. The template is editable in Settings -> Action Prompts.
import {
	interpolateActionPromptTemplate,
	type PromptTemplateVariable,
	resolveActionPromptTemplate,
} from "@/prompts/action-prompt-template";

export type BranchDivergencePromptAction = "resolve_divergence";

export const BRANCH_DIVERGENCE_PROMPT_VARIABLES: readonly PromptTemplateVariable[] = [
	{ key: "base_ref", token: "{{base_ref}}", description: "the branch being reconciled onto origin" },
	{
		key: "worktree_path",
		token: "{{worktree_path}}",
		description: "the scratch worktree Kanban created for the rebase",
	},
	{
		key: "conflict_files",
		token: "{{conflict_files}}",
		description: "the files git stopped on, comma separated",
	},
];

const FALLBACK_BRANCH_DIVERGENCE_PROMPT =
	"Resolve the rebase conflicts in {{worktree_path}}, run `git -C {{worktree_path}} rebase --continue`, and report the result.";

export interface BranchDivergencePromptInput {
	baseRef: string;
	worktreePath: string;
	conflictFiles: readonly string[];
	template?: string | null;
	templateDefault?: string | null;
}

export function buildBranchDivergencePrompt(input: BranchDivergencePromptInput): string {
	const template = resolveActionPromptTemplate({
		customTemplate: input.template,
		defaultTemplate: input.templateDefault,
		fallbackTemplate: FALLBACK_BRANCH_DIVERGENCE_PROMPT,
	});
	return interpolateActionPromptTemplate(template, {
		base_ref: input.baseRef,
		worktree_path: input.worktreePath,
		conflict_files: input.conflictFiles.length > 0 ? input.conflictFiles.join(", ") : "(none listed)",
	});
}
