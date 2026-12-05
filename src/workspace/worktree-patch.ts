// Capture the dirty state of a disposable checkout as one `git apply`-able patch.
//
// Used by the task worktree (rebuild after a broken/removed directory) and by granted
// linked checkouts (rebuild after the owning task worktree was recreated), so both keep
// the same "a rebuild must be lossless" guarantee.
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import { lockedFileSystem } from "../fs/locked-file-system";
import { getGitStdout, runGit } from "./git-utils";

export interface CapturedWorktreePatch {
	headCommit: string;
	/** Unified diff of every dirty path; empty when the checkout is clean. */
	patch: string;
}

export function ensureTrailingNewline(value: string): string {
	return value.endsWith("\n") ? value : `${value}\n`;
}

export async function listUntrackedPaths(cwd: string): Promise<string[]> {
	const output = await getGitStdout(["ls-files", "--others", "--exclude-standard", "-z"], cwd, {
		trimStdout: false,
	});
	return output
		.split("\0")
		.map((path) => path.trim())
		.filter((path) => path.length > 0);
}

export async function captureWorktreePatch(cwd: string): Promise<CapturedWorktreePatch> {
	const headCommit = await getGitStdout(["rev-parse", "--verify", "HEAD"], cwd);

	const trackedResult = await runGit(cwd, ["diff", "--binary", "HEAD", "--"], { trimStdout: false });
	if (!trackedResult.ok && trackedResult.exitCode !== 1) {
		throw new Error(trackedResult.error ?? "Failed to capture tracked diff.");
	}
	const chunks = trackedResult.stdout.trim().length > 0 ? [ensureTrailingNewline(trackedResult.stdout)] : [];

	for (const relativePath of await listUntrackedPaths(cwd)) {
		const untrackedResult = await runGit(cwd, ["diff", "--binary", "--no-index", "--", "/dev/null", relativePath], {
			trimStdout: false,
		});
		if (!untrackedResult.ok && untrackedResult.exitCode !== 1) {
			continue;
		}
		if (untrackedResult.stdout.trim().length > 0) {
			chunks.push(ensureTrailingNewline(untrackedResult.stdout));
		}
	}

	return { headCommit, patch: chunks.join("") };
}

export async function writeWorktreePatch(options: {
	patchesRootPath: string;
	filename: string;
	patch: string;
}): Promise<string> {
	await mkdir(options.patchesRootPath, { recursive: true });
	const patchPath = join(options.patchesRootPath, options.filename);
	await lockedFileSystem.writeTextFileAtomic(patchPath, options.patch);
	return patchPath;
}

export async function applyWorktreePatch(options: { cwd: string; patchPath: string }): Promise<void> {
	await getGitStdout(["apply", "--binary", "--whitespace=nowarn", options.patchPath], options.cwd);
}
