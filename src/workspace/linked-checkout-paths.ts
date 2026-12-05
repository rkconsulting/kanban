// Layout for a task's *granted* checkouts.
//
// A Kanban task owns exactly one worktree, which is what the injected worktree contract
// says. When a task legitimately needs a second repository (an interrelated project), the
// perimeter is widened by Kanban rather than by the agent walking out of the sandbox:
//
//   <task worktree>/.kanban/checkouts/<label>     linked git worktree of the other repo
//
// The location is deliberately *inside* the worktree so "work only inside this directory"
// stays literally true, and the container is self-ignoring (`*`) so the nested checkout
// never shows up in `git ls-files --others` / the Changes view / `changedFiles`.
import { resolve, sep } from "node:path";

export const LINKED_CHECKOUT_CONTAINER_SEGMENTS = [".kanban", "checkouts"] as const;
export const LINKED_CHECKOUT_CONTAINER_IGNORE_FILENAME = ".gitignore";
export const LINKED_CHECKOUT_CONTAINER_IGNORE_CONTENT = "*\n";
export const MAX_LINKED_CHECKOUT_LABEL_LENGTH = 64;

const LABEL_INVALID_CHARS = /[^a-z0-9._-]+/gu;
const LABEL_REPEATED_DASHES = /-{2,}/gu;
const LABEL_EDGE_DOTS_AND_DASHES = /^[-.]+|[-.]+$/gu;

/**
 * Normalize a user/agent-supplied label into a safe single path segment.
 *
 * Returns `null` for anything that cannot be a directory name, so callers can produce
 * their own message instead of guessing at a thrown error.
 */
export function normalizeLinkedCheckoutLabel(raw: string): string | null {
	const trimmed = raw.trim();
	if (!trimmed) {
		return null;
	}
	const slug = trimmed
		.toLowerCase()
		.replace(LABEL_INVALID_CHARS, "-")
		.replace(LABEL_REPEATED_DASHES, "-")
		.replace(LABEL_EDGE_DOTS_AND_DASHES, "");
	if (!slug || slug === "." || slug === ".." || slug.length > MAX_LINKED_CHECKOUT_LABEL_LENGTH) {
		return null;
	}
	return slug;
}

export function getLinkedCheckoutContainerPath(worktreePath: string): string {
	return [worktreePath, ...LINKED_CHECKOUT_CONTAINER_SEGMENTS].join(sep);
}

export function getLinkedCheckoutPath(worktreePath: string, label: string): string {
	return [getLinkedCheckoutContainerPath(worktreePath), label].join(sep);
}

/**
 * Resolve the task worktree that contains `candidatePath`, when the path is inside one of
 * its granted checkouts. Used to keep a `kanban …` invocation made from a linked checkout
 * attached to the task instead of minting a phantom project.
 */
export function resolveLinkedCheckoutWorktreePath(candidatePath: string): string | null {
	const resolved = resolve(candidatePath);
	const marker = `${sep}.kanban${sep}checkouts${sep}`;
	const index = resolved.lastIndexOf(marker);
	if (index <= 0) {
		return null;
	}
	const worktreePath = resolved.slice(0, index);
	return worktreePath || null;
}

export function isLinkedCheckoutPath(candidatePath: string): boolean {
	return resolveLinkedCheckoutWorktreePath(candidatePath) !== null;
}
