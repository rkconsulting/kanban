// The one shape of a link to a Kanban task.
//
// The web UI routes a project by its first path segment and the open task by `?task=`, so a link
// needs both. It is navigation only: a handoff starts its task in the runtime, and a link that
// also started things would turn opening a card into spending money.

export interface TaskDeepLinkInput {
	/** Runtime origin, e.g. `http://127.0.0.1:3484`. */
	origin: string;
	projectId: string;
	taskId: string;
}

export function buildTaskDeepLink(input: TaskDeepLinkInput): string {
	const origin = input.origin.replace(/\/+$/u, "");
	return `${origin}/${encodeURIComponent(input.projectId)}?task=${encodeURIComponent(input.taskId)}`;
}
