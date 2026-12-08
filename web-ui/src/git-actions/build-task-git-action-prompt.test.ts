import { describe, expect, it } from "vitest";

import {
	buildTaskGitActionPrompt,
	TASK_GIT_BASE_REF_PROMPT_VARIABLE,
} from "@/git-actions/build-task-git-action-prompt";

describe("buildTaskGitActionPrompt", () => {
	it("interpolates the shared base ref variable into custom templates", () => {
		expect(
			buildTaskGitActionPrompt({
				action: "commit",
				workspaceInfo: {
					taskId: "task-123",
					path: "/tmp/task-123",
					exists: true,
					baseRef: "main",
					branch: null,
					isDetached: true,
					headCommit: "abc123",
				},
				templates: {
					commitPromptTemplate: `Commit onto ${TASK_GIT_BASE_REF_PROMPT_VARIABLE.token}.`,
				},
			}),
		).toBe("Commit onto main.");
	});

	it("falls back to the default action prompt when no template is configured", () => {
		expect(
			buildTaskGitActionPrompt({
				action: "pr",
				workspaceInfo: {
					taskId: "task-123",
					path: "/tmp/task-123",
					exists: true,
					baseRef: "main",
					branch: null,
					isDetached: true,
					headCommit: "abc123",
				},
			}),
		).toBe("Handle this pull request action using the provided git context.");
	});

	it("prefers the configured feature branch template over the shipped default", () => {
		expect(
			buildTaskGitActionPrompt({
				action: "feature",
				workspaceInfo: {
					taskId: "task-123",
					path: "/tmp/task-123",
					exists: true,
					baseRef: "main",
					branch: null,
					isDetached: true,
					headCommit: "abc123",
				},
				templates: {
					featurePromptTemplate: `Land on a new branch, never on ${TASK_GIT_BASE_REF_PROMPT_VARIABLE.token}.`,
					featurePromptTemplateDefault: "Shipped default.",
				},
			}),
		).toBe("Land on a new branch, never on main.");
	});

	it("uses the shipped feature template default when the runtime supplies one", () => {
		expect(
			buildTaskGitActionPrompt({
				action: "feature",
				workspaceInfo: {
					taskId: "task-123",
					path: "/tmp/task-123",
					exists: true,
					baseRef: "release",
					branch: null,
					isDetached: true,
					headCommit: "abc123",
				},
				templates: {
					featurePromptTemplate: null,
					featurePromptTemplateDefault: `${TASK_GIT_BASE_REF_PROMPT_VARIABLE.token} stays untouched.`,
				},
			}),
		).toBe("release stays untouched.");
	});

	it("has a fallback for the feature action when nothing is configured", () => {
		expect(
			buildTaskGitActionPrompt({
				action: "feature",
				workspaceInfo: {
					taskId: "task-123",
					path: "/tmp/task-123",
					exists: true,
					baseRef: "main",
					branch: null,
					isDetached: true,
					headCommit: "abc123",
				},
			}),
		).toBe("Land this work on a new feature branch instead of the base branch.");
	});
});
