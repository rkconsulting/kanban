// Seeds project links the way the runtime stores them.
//
// Links are machine-local and keyed by workspace id, so a test that grants a checkout has to
// register both projects in the index first — that is what makes the link resolve instead of
// reading as "the linked project is missing".
import { writeLinkedProjectLinks } from "../../src/workspace/linked-project-links";
import { writeWorkspaceIndex } from "./workspace-index";

export interface LinkedProjectFixture {
	workspaceId: string;
	repoPath: string;
}

/** Registers the given projects and links the first one to the rest by label. */
export async function seedLinkedProjects(
	from: LinkedProjectFixture,
	links: Array<{ label: string; project: LinkedProjectFixture }>,
): Promise<void> {
	await writeWorkspaceIndex([from, ...links.map((link) => link.project)]);
	await writeLinkedProjectLinks(
		from.workspaceId,
		links.map((link) => ({ label: link.label, projectId: link.project.workspaceId })),
	);
}
