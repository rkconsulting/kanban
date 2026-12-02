import { describe, expect, it } from "vitest";

import {
	buildTaskKnowledgePrompt,
	TASK_KNOWLEDGE_ACTION_LABELS,
	TASK_KNOWLEDGE_PROMPT_VARIABLES,
} from "@/agent-actions/task-knowledge-prompts";

const RUNTIME_MEMORY_DEFAULT = "Memory for {{repo_path}} lives in {{memory_path}}; add bullets to {{memory_path}}.";
const RUNTIME_CLINE_RULES_DEFAULT = "Add one reusable lesson to .clinerules in the current worktree.";

const RUNTIME_TEMPLATES = {
	projectMemoryPromptTemplate: RUNTIME_MEMORY_DEFAULT,
	clineRulesPromptTemplate: RUNTIME_CLINE_RULES_DEFAULT,
	projectMemoryPromptTemplateDefault: RUNTIME_MEMORY_DEFAULT,
	clineRulesPromptTemplateDefault: RUNTIME_CLINE_RULES_DEFAULT,
};

describe("buildTaskKnowledgePrompt", () => {
	it("interpolates the repo and memory paths into the project-memory template", () => {
		const prompt = buildTaskKnowledgePrompt({
			action: "project_memory",
			repoPath: "/Users/rob/repo",
			templates: RUNTIME_TEMPLATES,
		});

		expect(prompt).toContain("Memory for /Users/rob/repo lives in /Users/rob/repo/.kanban/memory.md");
		expect(prompt).not.toContain("{{repo_path}}");
		expect(prompt).not.toContain("{{memory_path}}");
	});

	it("prefers the user override over the runtime default", () => {
		const prompt = buildTaskKnowledgePrompt({
			action: "project_memory",
			repoPath: "/Users/rob/repo",
			templates: {
				...RUNTIME_TEMPLATES,
				projectMemoryPromptTemplate: "Custom memory prompt for {{memory_path}}",
			},
		});

		expect(prompt).toBe("Custom memory prompt for /Users/rob/repo/.kanban/memory.md");
	});

	it("falls back to a worktree lookup when the repo root is unknown", () => {
		const prompt = buildTaskKnowledgePrompt({
			action: "project_memory",
			repoPath: null,
			templates: RUNTIME_TEMPLATES,
		});

		expect(prompt).toContain("git worktree list --porcelain");
		expect(prompt).not.toContain("undefined");
	});

	it("uses the .clinerules template unchanged", () => {
		const prompt = buildTaskKnowledgePrompt({
			action: "cline_rules",
			repoPath: "/Users/rob/repo",
			templates: RUNTIME_TEMPLATES,
		});

		expect(prompt).toBe(RUNTIME_CLINE_RULES_DEFAULT);
		expect(prompt).not.toContain("memory.md");
	});

	it("falls back to a short built-in prompt when no templates are available", () => {
		const prompt = buildTaskKnowledgePrompt({ action: "cline_rules" });

		expect(prompt.trim().length).toBeGreaterThan(0);
		expect(prompt).not.toContain("{{");
	});

	it("exposes labels and variables for the settings UI", () => {
		expect(TASK_KNOWLEDGE_ACTION_LABELS.project_memory).toBe("Create Project Memory");
		expect(TASK_KNOWLEDGE_ACTION_LABELS.cline_rules).toBe("Add to .clinerules");
		expect(TASK_KNOWLEDGE_PROMPT_VARIABLES.project_memory.map((variable) => variable.token)).toEqual([
			"{{repo_path}}",
			"{{memory_path}}",
		]);
		expect(TASK_KNOWLEDGE_PROMPT_VARIABLES.cline_rules).toEqual([]);
	});
});
