// The commit message a land uses when it has to commit leftover work itself.
//
// The agent writes the message on the normal path (`kanban task land --message "<subject>"`, or it
// commits first and land keeps that commit untouched). This module only covers the leftovers case,
// where a commit is unavoidable: it must still read like a person wrote it, so the card's title is
// the subject and the task id is the last resort - never `Kanban task <id>: land work`.
import { resolveTaskTitle } from "../core/task-title";

/** Git's own soft limit for a subject line; longer ones get cut by `git log --oneline`. */
const MAX_SUBJECT_LENGTH = 72;

export interface TaskLandCommitSubjectInput {
	taskId: string;
	/** The card's title, already resolved from the title or the prompt. */
	title?: string | null;
	/** The card's prompt, used only when it has no title. */
	prompt?: string | null;
}

function normalizeSubject(subject: string): string {
	const singleLine = subject.replace(/\s+/gu, " ").trim();
	if (singleLine.length <= MAX_SUBJECT_LENGTH) {
		return singleLine;
	}
	return `${singleLine.slice(0, MAX_SUBJECT_LENGTH - 3).trimEnd()}...`;
}

/**
 * A subject for the commit land creates. A card always has a title (it is derived from the prompt
 * when the user did not write one), so the fallback exists only for a card that is already gone.
 */
export function buildTaskLandCommitSubject(input: TaskLandCommitSubjectInput): string {
	const title = input.title?.trim()
		? resolveTaskTitle(input.title, input.prompt ?? "")
		: input.prompt?.trim()
			? resolveTaskTitle(null, input.prompt)
			: "";
	const subject = normalizeSubject(title);
	if (subject) {
		return subject;
	}
	return `Kanban task ${input.taskId}`;
}
