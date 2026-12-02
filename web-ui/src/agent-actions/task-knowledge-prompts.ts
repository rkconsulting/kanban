// Prompt builders for the "capture what we learned" action-row buttons.
// These prompts are sent into the task's agent session exactly like the commit
// and PR prompts, so the agent itself decides what is worth keeping. The
// templates are editable in Settings -> Action Prompts.
import {
	interpolateActionPromptTemplate,
	type PromptTemplateVariable,
	resolveActionPromptTemplate,
} from "@/prompts/action-prompt-template";

export type TaskKnowledgeAction = "project_memory" | "cline_rules";

export const TASK_KNOWLEDGE_ACTION_LABELS: Record<TaskKnowledgeAction, string> = {
	project_memory: "Create Project Memory",
	cline_rules: "Add to .clinerules",
};

const MEMORY_RELATIVE_PATH = ".kanban/memory.md";

const REPO_PATH_VARIABLE: PromptTemplateVariable = {
	key: "repo_path",
	token: "{{repo_path}}",
	description: "the main repository root (outside this task's worktree)",
};

const MEMORY_PATH_VARIABLE: PromptTemplateVariable = {
	key: "memory_path",
	token: "{{memory_path}}",
	description: `the absolute path to the project memory file (${MEMORY_RELATIVE_PATH})`,
};

export const TASK_KNOWLEDGE_PROMPT_VARIABLES: Record<TaskKnowledgeAction, readonly PromptTemplateVariable[]> = {
	project_memory: [REPO_PATH_VARIABLE, MEMORY_PATH_VARIABLE],
	cline_rules: [],
};

// Used only when the runtime does not provide its own default template.
const FALLBACK_PROJECT_MEMORY_PROMPT = "Update the project memory with the durable knowledge from this task.";
const FALLBACK_CLINE_RULES_PROMPT = "Capture the most reusable lesson from this task as Cline rules.";

export interface TaskKnowledgePromptTemplates {
	projectMemoryPromptTemplate?: string | null;
	clineRulesPromptTemplate?: string | null;
	projectMemoryPromptTemplateDefault?: string | null;
	clineRulesPromptTemplateDefault?: string | null;
}

interface BuildTaskKnowledgePromptInput {
	action: TaskKnowledgeAction;
	/** Main repo root (not the task worktree). Null when the workspace path is unknown. */
	repoPath?: string | null;
	templates?: TaskKnowledgePromptTemplates | null;
}

function resolveRepoRootHint(repoPath?: string | null): string {
	const trimmed = repoPath?.trim();
	if (trimmed) {
		return trimmed;
	}
	return "(unknown - resolve it with `git worktree list --porcelain` and use the checkout of the base branch)";
}

export function buildTaskKnowledgePrompt({ action, repoPath, templates }: BuildTaskKnowledgePromptInput): string {
	const repoRoot = resolveRepoRootHint(repoPath);
	if (action === "project_memory") {
		const template = resolveActionPromptTemplate({
			customTemplate: templates?.projectMemoryPromptTemplate,
			defaultTemplate: templates?.projectMemoryPromptTemplateDefault,
			fallbackTemplate: FALLBACK_PROJECT_MEMORY_PROMPT,
		});
		return interpolateActionPromptTemplate(template, {
			[REPO_PATH_VARIABLE.key]: repoRoot,
			[MEMORY_PATH_VARIABLE.key]: `${repoRoot}/${MEMORY_RELATIVE_PATH}`,
		});
	}
	return resolveActionPromptTemplate({
		customTemplate: templates?.clineRulesPromptTemplate,
		defaultTemplate: templates?.clineRulesPromptTemplateDefault,
		fallbackTemplate: FALLBACK_CLINE_RULES_PROMPT,
	});
}
