// The shape Kanban works with for a skill.
//
// `id` is what the agent runtime resolves (`/id`, the `skills` tool, and therefore the value a
// task card stores); `slug` is the directory name, which is what Kanban writes and deletes.
// For a skill Kanban authored the two are identical, but a hand-written skill can carry a
// frontmatter `name` that differs from its folder, and both must be addressable.
import type { SkillScope } from "./skill-paths";

export interface SkillSummaryRecord {
	id: string;
	/** Display name: the frontmatter `name`, or the directory when it has none. */
	name: string;
	/** Directory name — the writable identity. */
	slug: string;
	description: string;
	scope: SkillScope;
	/** Absolute path of the `SKILL.md` file. */
	path: string;
	/** Absolute path of the skill directory (base for relative references). */
	directory: string;
	/** True when Kanban may edit or delete it (project/global roots only). */
	editable: boolean;
	disabled: boolean;
	updatedAt: number;
}

export interface SkillRecord extends SkillSummaryRecord {
	/** The Markdown body after the frontmatter. */
	instructions: string;
}
