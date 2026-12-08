// Display labels for the task landing action buttons. Every surface that offers them
// (the detail action row, the review board card, Settings -> Action Prompts)
// reads these, so the wording cannot drift between the button and the prompt it
// sends. The commit prompt commits *and* pushes, hence the "+ Push".
import type { TaskGitAction } from "@/git-actions/build-task-git-action-prompt";

export const TASK_GIT_ACTION_LABELS: Record<TaskGitAction, string> = {
	commit: "Commit + Push",
	pr: "Open PR",
};

/**
 * Lands the same work on a branch of its own instead of the base ref. The two landing
 * actions deliberately oppose each other: Commit + Push moves the base ref, this one
 * leaves it untouched.
 */
export const TASK_FEATURE_BRANCH_ACTION_LABEL = "Open Feature Branch";
