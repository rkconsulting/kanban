// Where a project's task time records live.
//
// Machine-local on purpose: a record says how long *this* user spent on a task, which is billing
// evidence, not repository content. One file per project keeps the write cost independent of the
// board and leaves each task's record readable on its own.
import { createHash } from "node:crypto";
import { basename, join, resolve } from "node:path";

import { getRuntimeHomePath } from "../memory/project-memory-paths";

function slug(value: string): string {
	const normalized = value
		.toLowerCase()
		.replace(/[^a-z0-9._-]+/gu, "-")
		.replace(/^-+|-+$/gu, "");
	return normalized.length > 0 ? normalized.slice(0, 40) : "project";
}

/** A stable, filesystem-safe identity for a repository path. */
export function resolveTimeTrackingProjectKey(repoPath: string): string {
	const digest = createHash("sha256").update(repoPath).digest("hex").slice(0, 10);
	return `${slug(basename(repoPath))}-${digest}`;
}

/** Where the per-project records live; overridable so a test (or an isolated run) never writes the real home. */
export function resolveTimeTrackingStoreDir(): string {
	const configured = process.env.KANBAN_TIME_TRACKING_STORE_DIR?.trim();
	return configured ? resolve(configured) : join(getRuntimeHomePath(), "time-tracking");
}

export function resolveTimeTrackingStorePath(repoPath: string): string {
	return join(resolveTimeTrackingStoreDir(), `${resolveTimeTrackingProjectKey(repoPath)}.json`);
}
