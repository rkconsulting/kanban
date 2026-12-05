// Display labels for the two git action buttons. Every surface that offers them
// (the detail action row, the review board card, Settings -> Action Prompts)
// reads these, so the wording cannot drift between the button and the prompt it
// sends. The commit prompt commits *and* pushes, hence the "+ Push".
import type { TaskGitAction } from "@/git-actions/build-task-git-action-prompt";

export const TASK_GIT_ACTION_LABELS: Record<TaskGitAction, string> = {
	commit: "Commit + Push",
	pr: "Open PR",
};
