/**
 * A project as the sidebar renders it: the display name is the repository folder name,
 * the path is where that folder lives.
 */
export interface SortableProject {
	name: string;
	path: string;
}

/**
 * Orders projects the way the sidebar shows them: alphabetically by the **displayed name**.
 *
 * Sorting by path instead groups projects by their parent directory, so a repo kept outside the
 * usual workspace root (`~/dev/bts-mcp` next to `~/dev/projects/*`) jumps to the top and the list
 * reads as unsorted. Names can collide (two `kanban` checkouts in different parents), so the path
 * breaks ties and keeps the order deterministic.
 */
export function sortProjectsByName<T extends SortableProject>(projects: readonly T[]): T[] {
	return [...projects].sort((a, b) => a.name.localeCompare(b.name) || a.path.localeCompare(b.path));
}
