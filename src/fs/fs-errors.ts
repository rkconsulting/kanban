// Shared filesystem error predicates.
//
// Reading an optional file or directory is a normal outcome in Kanban (a project may have no
// memory, no skills, no worktree state yet), so the "this does not exist" test lives in one
// place instead of being re-typed at every call site.
export function isMissingFileError(error: unknown): boolean {
	return (
		typeof error === "object" &&
		error !== null &&
		"code" in error &&
		((error as NodeJS.ErrnoException).code === "ENOENT" || (error as NodeJS.ErrnoException).code === "ENOTDIR")
	);
}
