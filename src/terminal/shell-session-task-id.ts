// Task-id shapes for the shell terminals Kanban opens itself.
//
// A shell terminal is a PTY session, not a board card, yet it lives in the same task-session
// summary map as the cards (`sessions.json`) and reports `running` for as long as the process
// lives. Anything that reasons about *task* sessions has to exclude these ids explicitly,
// otherwise merely opening the terminal leaves the board looking busy forever.
//
// The runtime owns this module because the sidebar's running-task count is computed there
// (`running-task-session.ts`); the web-ui reads it through the `@runtime-shell-session-task-id`
// alias so both sides share one definition.
export const HOME_TERMINAL_TASK_ID = "__home_terminal__";
const DETAIL_TERMINAL_TASK_PREFIX = "__detail_terminal__:";

export function getDetailTerminalTaskId(taskId: string): string {
	return `${DETAIL_TERMINAL_TASK_PREFIX}${taskId}`;
}

export function isShellSessionTaskId(taskId: string): boolean {
	return taskId === HOME_TERMINAL_TASK_ID || taskId.startsWith(DETAIL_TERMINAL_TASK_PREFIX);
}
