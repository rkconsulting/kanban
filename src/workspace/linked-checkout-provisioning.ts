// Provisioning for granted checkouts: create the linked worktree, keep the task worktree's
// own git state clean, and restore everything after a rebuild.
//
// Split from `linked-checkouts.ts` (grants + status) so neither module carries both concerns.
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { dirname, join } from "node:path";

import { lockedFileSystem } from "../fs/locked-file-system";
import { getRuntimeHomePath } from "../state/workspace-state";
import { runGit } from "./git-utils";
import {
	LINKED_CHECKOUT_CONTAINER_IGNORE_CONTENT,
	LINKED_CHECKOUT_CONTAINER_IGNORE_FILENAME,
} from "./linked-checkout-paths";
import { type LinkedCheckoutGrant, readLinkedCheckoutStatus, resolveLinkedCheckoutGrants } from "./linked-checkouts";
import type { TaskWorktreeLinkedCheckoutState } from "./task-worktree-state";
import { readTaskWorktreeState } from "./task-worktree-state";
import { applyWorktreePatch, captureWorktreePatch, writeWorktreePatch } from "./worktree-patch";

const LINKED_CHECKOUT_PATCHES_DIR_NAME = "linked-checkout-patches";

function getLinkedCheckoutPatchesRootPath(): string {
	return join(getRuntimeHomePath(), LINKED_CHECKOUT_PATCHES_DIR_NAME);
}

/**
 * Create the linked worktree. `startPoint` may be a saved head commit from a previous
 * incarnation of the task worktree, which keeps a rebuild lossless.
 */
export async function materializeLinkedCheckout(
	grant: LinkedCheckoutGrant,
	options: { startPoint?: string } = {},
): Promise<{ ok: boolean; error?: string }> {
	try {
		const containerPath = dirname(grant.checkoutPath);
		await mkdir(containerPath, { recursive: true });
		// Self-ignoring container: the checkout must never appear as untracked files in the
		// task worktree's `git status`, its Changes view, or its `changedFiles` count. Written
		// only when missing, because ensure runs on every session start.
		const ignorePath = join(containerPath, LINKED_CHECKOUT_CONTAINER_IGNORE_FILENAME);
		if ((await readFile(ignorePath, "utf8").catch(() => null)) !== LINKED_CHECKOUT_CONTAINER_IGNORE_CONTENT) {
			await lockedFileSystem.writeTextFileAtomic(ignorePath, LINKED_CHECKOUT_CONTAINER_IGNORE_CONTENT);
		}
		await runGit(grant.repoPath, ["worktree", "prune"]);
		let startPoint = options.startPoint?.trim() || grant.baseRef;
		if (!startPoint) {
			const head = await runGit(grant.repoPath, ["rev-parse", "--verify", "HEAD"]);
			startPoint = head.ok ? head.stdout : "";
		}
		if (!startPoint) {
			return { ok: false, error: `No usable starting commit for linked checkout "${grant.label}".` };
		}
		const added = await runGit(grant.repoPath, ["worktree", "add", "--detach", grant.checkoutPath, startPoint]);
		if (!added.ok) {
			return { ok: false, error: added.stderr || added.output || "git worktree add failed." };
		}
		return { ok: true };
	} catch (error) {
		return { ok: false, error: error instanceof Error ? error.message : String(error) };
	}
}

export async function removeLinkedCheckout(grant: LinkedCheckoutGrant): Promise<void> {
	await runGit(grant.repoPath, ["worktree", "remove", "--force", grant.checkoutPath]).catch(() => null);
	await runGit(grant.repoPath, ["worktree", "prune"]).catch(() => null);
	await rm(grant.checkoutPath, { recursive: true, force: true }).catch(() => null);
}

/**
 * Save every granted checkout so the task worktree can be rebuilt exactly.
 *
 * The HEAD commit is recorded unconditionally (a clean checkout with its own commits is the
 * common case); the dirty patch only when there is one.
 */
export async function captureLinkedCheckoutStates(options: {
	taskId: string;
	grants: LinkedCheckoutGrant[];
}): Promise<TaskWorktreeLinkedCheckoutState[]> {
	const records: TaskWorktreeLinkedCheckoutState[] = [];
	for (const grant of options.grants) {
		try {
			const captured = await captureWorktreePatch(grant.checkoutPath);
			const patchPath =
				captured.patch.length > 0
					? await writeWorktreePatch({
							patchesRootPath: getLinkedCheckoutPatchesRootPath(),
							filename: `${options.taskId}.${grant.label}.${captured.headCommit}.patch`,
							patch: captured.patch,
						})
					: null;
			records.push({
				label: grant.label,
				repoPath: grant.repoPath,
				baseRef: grant.baseRef,
				headCommit: captured.headCommit,
				patchPath,
			});
		} catch {
			// Best effort: an unreadable checkout still keeps its declaration record.
			records.push({
				label: grant.label,
				repoPath: grant.repoPath,
				baseRef: grant.baseRef,
				headCommit: "",
				patchPath: null,
			});
		}
	}
	return records;
}

/** Drop the saved patches of a task whose worktree state was deleted for good. */
export async function deleteLinkedCheckoutPatchFiles(taskId: string): Promise<void> {
	const patchesRootPath = getLinkedCheckoutPatchesRootPath();
	try {
		const entries = await readdir(patchesRootPath);
		await Promise.all(
			entries
				.filter((entry) => entry.startsWith(`${taskId}.`))
				.map((entry) => rm(join(patchesRootPath, entry), { force: true })),
		);
	} catch {
		// Nothing saved.
	}
}

/** Re-create any granted checkout that is missing (task worktree rebuild, shutdown cleanup). */
export async function ensureLinkedCheckoutsForTask(options: {
	repoRoot: string;
	taskId: string;
	worktreePath: string;
}): Promise<{ warning?: string }> {
	const grants = await resolveLinkedCheckoutGrants(options);
	if (grants.length === 0) {
		return {};
	}
	const savedStates = (await readTaskWorktreeState(options.taskId))?.linkedCheckouts ?? [];
	const failures: string[] = [];
	for (const grant of grants) {
		if ((await readLinkedCheckoutStatus(grant)).exists) {
			continue;
		}
		const saved = savedStates.find((entry) => entry.label === grant.label);
		const materialized = await materializeLinkedCheckout(grant, {
			...(saved?.headCommit ? { startPoint: saved.headCommit } : {}),
		});
		if (!materialized.ok) {
			failures.push(`${grant.label}: ${materialized.error ?? "could not be created"}`);
			continue;
		}
		if (saved?.patchPath) {
			try {
				await applyWorktreePatch({ cwd: grant.checkoutPath, patchPath: saved.patchPath });
			} catch {
				failures.push(`${grant.label}: its saved uncommitted changes could not be reapplied`);
			}
		}
	}
	if (failures.length === 0) {
		return {};
	}
	return {
		warning: `Kanban could not restore every linked checkout (${failures.join("; ")}). Retry the step that failed, or ask the user to re-grant it.`,
	};
}
