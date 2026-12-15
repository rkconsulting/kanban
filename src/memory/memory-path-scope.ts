// Which changes belong to Kanban itself rather than to the user's work.
//
// Project memory is written by a background pass, so a commit that only touches
// `.kanban/**` is Kanban's own bookkeeping. That distinction is what lets the runtime move
// a branch without asking - a rebase that only has to replay memory commits is not moving
// anything the user wrote - and it is the gate in front of every automatic memory push.
//
// `.kanban` is Kanban's directory wherever it appears, because a project root can be a
// subdirectory of the checkout git reports.
import { runGit } from "../workspace/git-utils";

const KANBAN_DIR_NAME = ".kanban";

/** True for a repository-relative path inside Kanban's own `.kanban/` directory. */
export function isMemoryPath(path: string): boolean {
	const normalized = path.trim().replace(/\\/gu, "/").replace(/^\.\//u, "");
	if (!normalized) {
		return false;
	}
	return normalized.split("/").includes(KANBAN_DIR_NAME);
}

/** True when every path is Kanban-owned, and there is at least one. */
export function isMemoryOnlyPaths(paths: readonly string[]): boolean {
	return paths.length > 0 && paths.every((path) => isMemoryPath(path));
}

function parsePathLines(stdout: string): string[] {
	return stdout
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
}

/**
 * Files touched by the local commits in `remoteRef..HEAD`.
 *
 * Deliberately the commit range and not `git diff remoteRef HEAD`: a tree diff also lists every
 * file the *incoming* side changed, so a checkout that is behind origin (which it is right after
 * any land) would never read as memory-only even when its only local commit is one.
 */
export async function readAheadChangedPaths(path: string, remoteRef: string): Promise<string[]> {
	const result = await runGit(path, ["log", "--pretty=format:", "--name-only", `${remoteRef}..HEAD`]);
	return result.ok ? [...new Set(parsePathLines(result.stdout))] : [];
}

/** Files touched by the commit `ref` points at. */
export async function readCommitChangedPaths(path: string, ref: string): Promise<string[]> {
	const result = await runGit(path, ["show", "--name-only", "--pretty=format:", ref]);
	return result.ok ? parsePathLines(result.stdout) : [];
}

/**
 * True when the local branch is ahead of `remoteRef` and every one of those commits only
 * touches Kanban's own files. Callers use it to decide that a divergence is Kanban noise
 * rather than the user's work.
 */
export async function isMemoryOnlyAhead(path: string, remoteRef: string): Promise<boolean> {
	const count = await runGit(path, ["rev-list", "--count", `${remoteRef}..HEAD`]);
	if (!count.ok) {
		return false;
	}
	const ahead = Number.parseInt(count.stdout.trim(), 10);
	if (!Number.isFinite(ahead) || ahead <= 0) {
		return false;
	}
	return isMemoryOnlyPaths(await readAheadChangedPaths(path, remoteRef));
}
