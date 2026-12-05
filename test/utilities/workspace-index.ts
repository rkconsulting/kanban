// Writes a workspace index the way the runtime stores it, so tests that read
// "the projects on this machine" exercise the real reader instead of a mock.
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { getRuntimeHomePath } from "../../src/memory/project-memory-paths";

export interface WorkspaceIndexFixtureEntry {
	workspaceId: string;
	repoPath: string;
}

export async function writeWorkspaceIndex(entries: WorkspaceIndexFixtureEntry[]): Promise<void> {
	const indexPath = join(getRuntimeHomePath(), "workspaces", "index.json");
	await mkdir(dirname(indexPath), { recursive: true });
	await writeFile(
		indexPath,
		JSON.stringify({
			version: 1,
			entries: Object.fromEntries(entries.map((entry) => [entry.workspaceId, entry])),
			repoPathToId: Object.fromEntries(entries.map((entry) => [entry.repoPath, entry.workspaceId])),
		}),
		"utf8",
	);
}
