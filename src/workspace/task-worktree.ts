import { lstat, mkdir, readdir, readFile, rm, symlink } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";

import type {
	RuntimeTaskWorkspaceInfoResponse,
	RuntimeWorktreeDeleteResponse,
	RuntimeWorktreeEnsureResponse,
} from "../core/api-contract";
import { type LockRequest, lockedFileSystem } from "../fs/locked-file-system";
import { getRuntimeHomePath, getTaskWorktreesHomePath, loadWorkspaceContext } from "../state/workspace-state";
import { getGitCommandErrorMessage, getGitStdout, readGitHeadInfo, resolveGitCommonDir, runGit } from "./git-utils";
import {
	captureLinkedCheckoutStates,
	deleteLinkedCheckoutPatchFiles,
	ensureLinkedCheckoutsForTask,
	removeLinkedCheckout,
} from "./linked-checkout-provisioning";
import { resolveLinkedCheckoutGrants } from "./linked-checkouts";
import { getWorkspaceFolderLabelForWorktreePath, normalizeTaskIdForWorktreePath } from "./task-worktree-path";
import {
	deleteTaskWorktreeState,
	readTaskWorktreeState,
	refreshTaskWorktreeState,
	saveTaskWorktreeState,
	type TaskWorktreeLinkedCheckoutState,
} from "./task-worktree-state";
import {
	buildSwapStagingPath,
	cleanupStaleSwapDirectories,
	pathExists,
	swapStagedDirectoryIntoPlace,
} from "./task-worktree-swap";
import { listTurbopackNodeModulesSymlinkSkipPaths } from "./task-worktree-turbopack";
import { applyWorktreePatch, captureWorktreePatch, writeWorktreePatch } from "./worktree-patch";

const KANBAN_MANAGED_EXCLUDE_BLOCK_START = "# kanban-managed-symlinked-ignored-paths:start";
const KANBAN_MANAGED_EXCLUDE_BLOCK_END = "# kanban-managed-symlinked-ignored-paths:end";
const KANBAN_TRASHED_TASK_PATCHES_DIR_NAME = "trashed-task-patches";
const KANBAN_TASK_WORKTREE_SETUP_LOCKFILE_NAME = "kanban-task-worktree-setup.lock";
const TASK_PATCH_FILE_SUFFIX = ".patch";

const SYMLINK_PATH_SEGMENT_BLACKLIST = new Set([
	".git",
	".DS_Store",
	"Thumbs.db",
	"Desktop.ini",
	"Icon\r",
	".Spotlight-V100",
	".Trashes",
]);

type CreateSymlink = (target: string, path: string, type: "dir" | "file") => Promise<void>;

export async function mirrorIgnoredPath(options: {
	sourcePath: string;
	targetPath: string;
	isDirectory: boolean;
	createSymlink?: CreateSymlink;
}): Promise<"mirrored" | "skipped"> {
	const createSymlink = options.createSymlink ?? symlink;
	try {
		await createSymlink(options.sourcePath, options.targetPath, options.isDirectory ? "dir" : "file");
		return "mirrored";
	} catch {
		return "skipped";
	}
}

function toPlatformRelativePath(path: string): string {
	return path
		.trim()
		.replaceAll("\\", "/")
		.replace(/\/+$/g, "")
		.split("/")
		.filter((segment) => segment.length > 0)
		.join("/");
}

function isMissingInitialCommitError(message: string): boolean {
	const normalizedMessage = message.trim().toLowerCase();
	if (!normalizedMessage) {
		return false;
	}

	return (
		normalizedMessage.includes("needed a single revision") ||
		normalizedMessage.includes("ambiguous argument") ||
		normalizedMessage.includes("unknown revision or path not in the working tree") ||
		normalizedMessage.includes("bad revision")
	);
}

function getWorktreeBaseRefResolutionErrorMessage(baseRef: string, errorMessage: string): string {
	if (!isMissingInitialCommitError(errorMessage)) {
		return errorMessage;
	}

	return `This repository does not have an initial commit yet, so Kanban cannot create a task worktree from base ref "${baseRef}". Create an initial commit, then try moving the task to in progress again.`;
}

async function tryRunGit(cwd: string, args: string[]): Promise<string | null> {
	const result = await runGit(cwd, args);
	return result.ok ? result.stdout : null;
}

async function getTaskWorktreeSetupLock(repoPath: string): Promise<LockRequest> {
	return {
		path: await resolveGitCommonDir(repoPath),
		type: "directory",
		lockfileName: KANBAN_TASK_WORKTREE_SETUP_LOCKFILE_NAME,
	};
}

export async function removeTaskWorktreeSetupLock(repoPath: string): Promise<boolean> {
	const lockPath = join(repoPath, ".git", KANBAN_TASK_WORKTREE_SETUP_LOCKFILE_NAME);
	const existed = await pathExists(lockPath);
	await rm(lockPath, { force: true, recursive: true });
	return existed;
}

async function withTaskWorktreeSetupLock<T>(repoPath: string, operation: () => Promise<T>): Promise<T> {
	return await lockedFileSystem.withLock(await getTaskWorktreeSetupLock(repoPath), operation);
}

function getWorktreesRootPath(taskId: string): string {
	const normalizedTaskId = normalizeTaskIdForWorktreePath(taskId);
	return join(getTaskWorktreesHomePath(), normalizedTaskId);
}

function getWorktreesBaseRootPath(): string {
	return getTaskWorktreesHomePath();
}

function getTrashedTaskPatchesRootPath(): string {
	return join(getRuntimeHomePath(), KANBAN_TRASHED_TASK_PATCHES_DIR_NAME);
}

export function getTaskWorktreePath(repoPath: string, taskId: string): string {
	const workspaceLabel = getWorkspaceFolderLabelForWorktreePath(repoPath);
	return join(getWorktreesRootPath(taskId), workspaceLabel);
}

function getTaskPatchFilePrefix(taskId: string): string {
	return `${normalizeTaskIdForWorktreePath(taskId)}.`;
}

function parseTaskPatchCommit(taskId: string, filename: string): string | null {
	const prefix = getTaskPatchFilePrefix(taskId);
	if (!filename.startsWith(prefix) || !filename.endsWith(TASK_PATCH_FILE_SUFFIX)) {
		return null;
	}
	const commit = filename.slice(prefix.length, -TASK_PATCH_FILE_SUFFIX.length).trim();
	return commit.length > 0 ? commit : null;
}

async function listTaskPatchFiles(taskId: string): Promise<string[]> {
	const patchesRootPath = getTrashedTaskPatchesRootPath();
	try {
		const entries = await readdir(patchesRootPath);
		return entries.filter((entry) => parseTaskPatchCommit(taskId, entry) !== null);
	} catch {
		return [];
	}
}

async function deleteTaskPatchFiles(taskId: string): Promise<void> {
	const patchesRootPath = getTrashedTaskPatchesRootPath();
	const filenames = await listTaskPatchFiles(taskId);
	await Promise.all(filenames.map((filename) => rm(join(patchesRootPath, filename), { force: true })));
}

async function findTaskPatch(taskId: string): Promise<{ path: string; commit: string } | null> {
	const patchesRootPath = getTrashedTaskPatchesRootPath();
	const filenames = await listTaskPatchFiles(taskId);
	const filename = filenames.sort().at(-1);
	if (!filename) {
		return null;
	}
	const commit = parseTaskPatchCommit(taskId, filename);
	if (!commit) {
		return null;
	}
	return {
		path: join(patchesRootPath, filename),
		commit,
	};
}

async function captureTaskPatch(options: {
	repoPath: string;
	taskId: string;
	worktreePath: string;
}): Promise<{ headCommit: string; patchWritten: boolean }> {
	const captured = await captureWorktreePatch(options.worktreePath);

	await deleteTaskPatchFiles(options.taskId);
	if (captured.patch.length === 0) {
		return { headCommit: captured.headCommit, patchWritten: false };
	}

	await writeWorktreePatch({
		patchesRootPath: getTrashedTaskPatchesRootPath(),
		filename: `${normalizeTaskIdForWorktreePath(options.taskId)}.${captured.headCommit}${TASK_PATCH_FILE_SUFFIX}`,
		patch: captured.patch,
	});
	return { headCommit: captured.headCommit, patchWritten: true };
}

async function applyTaskPatch(patchPath: string, worktreePath: string): Promise<void> {
	await applyWorktreePatch({ cwd: worktreePath, patchPath });
}

/**
 * Persist everything needed to rebuild a task worktree exactly as it is now.
 *
 * The patch only carries *dirty* working-tree changes, so the worktree HEAD commit is
 * recorded separately. Without it, rebuilding a clean worktree rewinds it to the task
 * base ref and silently drops the task's own commits.
 */
async function preserveTaskWorktreeState(options: {
	repoPath: string;
	taskId: string;
	baseRef: string;
	worktreePath: string;
	linkedCheckouts?: TaskWorktreeLinkedCheckoutState[];
}): Promise<{ headCommit: string | null; patchSaved: boolean; headSaved: boolean }> {
	let headCommit: string | null = null;
	let patchSaved = false;
	try {
		const captured = await captureTaskPatch({
			repoPath: options.repoPath,
			taskId: options.taskId,
			worktreePath: options.worktreePath,
		});
		headCommit = captured.headCommit;
		patchSaved = captured.patchWritten;
	} catch {
		headCommit = await tryRunGit(options.worktreePath, ["rev-parse", "--verify", "HEAD"]);
	}

	let headSaved = false;
	if (headCommit) {
		try {
			await saveTaskWorktreeState({
				taskId: options.taskId,
				baseRef: options.baseRef,
				headCommit,
				linkedCheckouts: options.linkedCheckouts ?? [],
			});
			headSaved = true;
		} catch {
			headSaved = false;
		}
	}

	return { headCommit, patchSaved, headSaved };
}

type TaskWorktreeProbe =
	| { state: "ready"; headCommit: string }
	| { state: "missing" }
	| { state: "broken"; message: string }
	| { state: "unavailable"; message: string };

/**
 * Classify a failed `git rev-parse HEAD` probe inside a task worktree.
 *
 * Only errors that prove the directory is not a usable worktree may trigger a rebuild.
 * Anything else (git could not run, permissions, transient exec failures) must leave the
 * directory untouched, otherwise one transient git hiccup force-removes a healthy
 * worktree full of uncommitted task work.
 */
export function isRebuildableWorktreeProbeError(message: string): boolean {
	const normalizedMessage = message.trim().toLowerCase();
	if (!normalizedMessage) {
		return false;
	}
	return (
		normalizedMessage.includes("not a git repository") ||
		normalizedMessage.includes("not a working tree") ||
		normalizedMessage.includes("must be run in a work tree") ||
		// A worktree with an unborn HEAD has no task work to lose.
		normalizedMessage.includes("needed a single revision")
	);
}

async function probeTaskWorktree(worktreePath: string): Promise<TaskWorktreeProbe> {
	if (!(await pathExists(worktreePath))) {
		return { state: "missing" };
	}
	const result = await runGit(worktreePath, ["rev-parse", "--verify", "HEAD"]);
	if (result.ok && result.stdout) {
		return { state: "ready", headCommit: result.stdout };
	}
	const message = result.output || result.error || "git rev-parse --verify HEAD failed";
	if (isRebuildableWorktreeProbeError(message)) {
		return { state: "broken", message };
	}
	return { state: "unavailable", message };
}

function buildWorktreeProbeUnavailableError(worktreePath: string, message: string): string {
	return `Could not inspect the task worktree at "${worktreePath}", so Kanban left it untouched. ${message}`;
}

/**
 * Best-effort bookkeeping: remember the head commit of a healthy worktree so a later
 * rebuild can restore it even if the directory is removed without a Kanban delete.
 */
async function rememberHealthyWorktreeHead(taskId: string, baseRef: string, headCommit: string): Promise<void> {
	try {
		await refreshTaskWorktreeState({ taskId, baseRef, headCommit });
	} catch {
		// Bookkeeping only; never fail an ensure because the record could not be written.
	}
}

/**
 * Re-create granted checkouts that went away with a rebuilt worktree.
 *
 * Best effort: a failure never fails the ensure, it rides back as a warning so the composer
 * can say the grant needs attention.
 */
async function restoreLinkedCheckouts(options: {
	repoPath: string;
	taskId: string;
	worktreePath: string;
}): Promise<string | undefined> {
	try {
		return (
			await ensureLinkedCheckoutsForTask({
				repoRoot: options.repoPath,
				taskId: options.taskId,
				worktreePath: options.worktreePath,
			})
		).warning;
	} catch {
		return undefined;
	}
}

function shouldSkipSymlink(relativePath: string): boolean {
	const segments = relativePath.split("/").filter((segment) => segment.length > 0);
	if (segments.length === 0) {
		return true;
	}
	return segments.some((segment) => SYMLINK_PATH_SEGMENT_BLACKLIST.has(segment));
}

function isPathWithinRoot(path: string, root: string): boolean {
	return path === root || path.startsWith(`${root}/`);
}

function getUniquePaths(relativePaths: string[]): string[] {
	const uniquePaths = Array.from(new Set(relativePaths.map((path) => toPlatformRelativePath(path)).filter(Boolean)));
	uniquePaths.sort((left, right) => {
		const leftDepth = left.split("/").length;
		const rightDepth = right.split("/").length;
		if (leftDepth !== rightDepth) {
			return leftDepth - rightDepth;
		}
		return left.localeCompare(right);
	});

	const roots: string[] = [];
	for (const path of uniquePaths) {
		if (roots.some((root) => isPathWithinRoot(path, root))) {
			continue;
		}
		roots.push(path);
	}

	return roots;
}

async function listIgnoredPaths(repoPath: string): Promise<string[]> {
	const output = await getGitStdout(
		["ls-files", "--others", "--ignored", "--exclude-per-directory=.gitignore", "--directory"],
		repoPath,
	);
	return output
		.split("\n")
		.map((line) => toPlatformRelativePath(line))
		.filter((line) => line.length > 0);
}

async function worktreeHasConfiguredSubmodules(worktreePath: string): Promise<boolean> {
	const gitmodulesPath = join(worktreePath, ".gitmodules");
	if (!(await pathExists(gitmodulesPath))) {
		return false;
	}

	const result = await runGit(worktreePath, [
		"config",
		"--file",
		gitmodulesPath,
		"--get-regexp",
		"^submodule\\..*\\.path$",
	]);
	return result.ok && result.stdout.length > 0;
}

function escapeGitIgnoreLiteral(path: string): string {
	const normalized = toPlatformRelativePath(path);
	return normalized
		.replace(/\\/g, "\\\\")
		.replace(/^([#!])/u, "\\$1")
		.replace(/([*?[])/g, "\\$1");
}

function stripManagedExcludeBlock(content: string): string {
	const lines = content.split("\n");
	const nextLines: string[] = [];
	let insideManagedBlock = false;
	for (const line of lines) {
		if (line === KANBAN_MANAGED_EXCLUDE_BLOCK_START) {
			insideManagedBlock = true;
			continue;
		}
		if (line === KANBAN_MANAGED_EXCLUDE_BLOCK_END) {
			insideManagedBlock = false;
			continue;
		}
		if (!insideManagedBlock) {
			nextLines.push(line);
		}
	}
	return nextLines.join("\n").replace(/\n+$/g, "");
}

async function syncManagedIgnoredPathExcludes(repoPath: string, relativePaths: string[]): Promise<void> {
	const excludePathOutput = await getGitStdout(["rev-parse", "--git-path", "info/exclude"], repoPath);
	if (!excludePathOutput) {
		return;
	}
	const excludePath = isAbsolute(excludePathOutput) ? excludePathOutput : join(repoPath, excludePathOutput);

	const existingContent = await readFile(excludePath, "utf8").catch(() => "");
	const preservedContent = stripManagedExcludeBlock(existingContent);
	const managedPaths = getUniquePaths(relativePaths);
	const managedBlock =
		managedPaths.length === 0
			? ""
			: [
					KANBAN_MANAGED_EXCLUDE_BLOCK_START,
					"# Keep symlinked ignored paths ignored inside Kanban task worktrees.",
					...managedPaths.map((relativePath) => `/${escapeGitIgnoreLiteral(relativePath)}`),
					KANBAN_MANAGED_EXCLUDE_BLOCK_END,
				].join("\n");

	const nextContent = [preservedContent, managedBlock].filter(Boolean).join("\n\n").replace(/\n+$/g, "");
	const normalizedNextContent = nextContent ? `${nextContent}\n` : "";
	if (normalizedNextContent === existingContent) {
		return;
	}

	await lockedFileSystem.writeTextFileAtomic(excludePath, normalizedNextContent);
}

async function syncIgnoredPathsIntoWorktree(repoPath: string, worktreePath: string): Promise<void> {
	const ignoredPaths = getUniquePaths(await listIgnoredPaths(repoPath)).filter(
		(relativePath) => !shouldSkipSymlink(relativePath),
	);
	const turbopackNodeModulesSkipPaths = new Set(await listTurbopackNodeModulesSymlinkSkipPaths(repoPath));
	const mirroredIgnoredPaths = ignoredPaths.filter((relativePath) => !turbopackNodeModulesSkipPaths.has(relativePath));

	await syncManagedIgnoredPathExcludes(repoPath, mirroredIgnoredPaths);
	for (const relativePath of mirroredIgnoredPaths) {
		if (shouldSkipSymlink(relativePath)) {
			continue;
		}

		const sourcePath = join(repoPath, relativePath);
		if (!(await pathExists(sourcePath))) {
			continue;
		}

		const targetPath = join(worktreePath, relativePath);
		if (await pathExists(targetPath)) {
			continue;
		}

		const sourceStat = await lstat(sourcePath);
		await mkdir(dirname(targetPath), { recursive: true });
		await mirrorIgnoredPath({
			sourcePath,
			targetPath,
			isDirectory: sourceStat.isDirectory(),
		});
	}
}

async function initializeSubmodulesIfNeeded(worktreePath: string): Promise<void> {
	if (!(await worktreeHasConfiguredSubmodules(worktreePath))) {
		return;
	}

	await getGitStdout(["submodule", "update", "--init", "--recursive"], worktreePath);
}

async function prepareNewTaskWorktree(repoPath: string, worktreePath: string): Promise<void> {
	try {
		await initializeSubmodulesIfNeeded(worktreePath);
		await syncIgnoredPathsIntoWorktree(repoPath, worktreePath);
	} catch (error) {
		await removeTaskWorktreeInternal(repoPath, worktreePath).catch(() => {});
		throw error;
	}
}

async function removeTaskWorktreeInternal(repoPath: string, worktreePath: string): Promise<boolean> {
	const existed = await pathExists(worktreePath);
	const removeResult = await runGit(repoPath, ["worktree", "remove", "--force", worktreePath]);
	if (!removeResult.ok) {
		// If remove failed (e.g. worktree in bad state), prune stale registrations
		// so git doesn't think the path is still registered after we rm it.
		await runGit(repoPath, ["worktree", "prune"]);
	}
	await rm(worktreePath, { recursive: true, force: true });
	return existed;
}

async function pruneEmptyParents(rootPath: string, fromPath: string): Promise<void> {
	let current = fromPath;
	while (current.startsWith(rootPath) && current !== rootPath) {
		try {
			const entries = await readdir(current);
			if (entries.length > 0) {
				return;
			}
			await rm(current, { recursive: true, force: true });
			current = dirname(current);
		} catch {
			return;
		}
	}
}

const WORKTREE_REBUILD_RETRY_HINT = "A tool call that ran while the worktree was rebuilt may have failed; retry it.";

async function applyStoredTaskPatch(options: {
	storedPatch: { path: string; commit: string } | null;
	baseCommit: string;
	worktreePath: string;
}): Promise<{ applied: boolean; warning?: string }> {
	if (!options.storedPatch || options.baseCommit !== options.storedPatch.commit) {
		return { applied: false };
	}
	try {
		await applyTaskPatch(options.storedPatch.path, options.worktreePath);
		return { applied: true };
	} catch (error) {
		return {
			applied: false,
			warning: `Saved task changes could not be reapplied automatically. ${getGitCommandErrorMessage(error)}`,
		};
	}
}

/**
 * Move a fully prepared staging worktree onto the live path.
 *
 * The live directory is only renamed aside once the replacement is complete, so a running
 * session never reads a directory that is still being checked out. If git cannot re-point the
 * worktree registration (or the promoted tree does not probe as usable) the previous in-place
 * rebuild runs instead: that keeps the task working at the cost of the window this avoids.
 */
async function promoteStagedWorktree(options: {
	repoPath: string;
	worktreePath: string;
	stagingPath: string;
	baseCommit: string;
	storedPatch: { path: string; commit: string } | null;
}): Promise<{ patchApplied: boolean; warning?: string }> {
	const stagedPatch = await applyStoredTaskPatch({
		storedPatch: options.storedPatch,
		baseCommit: options.baseCommit,
		worktreePath: options.stagingPath,
	});
	try {
		await swapStagedDirectoryIntoPlace({
			stagingPath: options.stagingPath,
			targetPath: options.worktreePath,
			beforePromote: async () => {
				// The previous tree was just moved aside, so its registration is stale.
				await runGit(options.repoPath, ["worktree", "prune"]);
			},
			finalize: async (targetPath) => {
				const repaired = await runGit(options.repoPath, ["worktree", "repair", targetPath]);
				if (!repaired.ok) {
					throw new Error(repaired.stderr || repaired.output || "git worktree repair failed.");
				}
				const probe = await probeTaskWorktree(targetPath);
				if (probe.state !== "ready") {
					throw new Error(`The rebuilt task worktree at "${targetPath}" is not usable.`);
				}
			},
		});
		return { patchApplied: stagedPatch.applied, warning: stagedPatch.warning };
	} catch {
		await cleanupStaleSwapDirectories(options.worktreePath);
		await runGit(options.repoPath, ["worktree", "prune"]);
		await removeTaskWorktreeInternal(options.repoPath, options.worktreePath);
		await getGitStdout(["worktree", "add", "--detach", options.worktreePath, options.baseCommit], options.repoPath);
		await prepareNewTaskWorktree(options.repoPath, options.worktreePath);
		const reappliedPatch = await applyStoredTaskPatch({
			storedPatch: options.storedPatch,
			baseCommit: options.baseCommit,
			worktreePath: options.worktreePath,
		});
		return {
			patchApplied: reappliedPatch.applied,
			warning: stagedPatch.warning ?? reappliedPatch.warning,
		};
	}
}

export async function ensureTaskWorktreeIfDoesntExist(options: {
	cwd: string;
	taskId: string;
	baseRef: string;
}): Promise<RuntimeWorktreeEnsureResponse> {
	try {
		const context = await loadWorkspaceContext(options.cwd);
		const taskId = normalizeTaskIdForWorktreePath(options.taskId);
		const worktreePath = getTaskWorktreePath(context.repoPath, taskId);
		const requestedBaseRef = options.baseRef.trim();

		// Ensure is called on every task start. Existing worktrees are authoritative: the
		// worktree HEAD is never compared to the base ref, so a base branch advancing can
		// not discard task progress. Only a missing or structurally broken directory is
		// (re)built, and a broken one is preserved before it is touched.
		const probe = await probeTaskWorktree(worktreePath);
		if (probe.state === "ready") {
			await rememberHealthyWorktreeHead(taskId, requestedBaseRef, probe.headCommit);
			await syncIgnoredPathsIntoWorktree(context.repoPath, worktreePath);
			const linkedWarning = await restoreLinkedCheckouts({
				repoPath: context.repoPath,
				taskId,
				worktreePath,
			});
			return {
				ok: true,
				path: worktreePath,
				baseRef: requestedBaseRef,
				baseCommit: probe.headCommit,
				...(linkedWarning ? { warning: linkedWarning } : {}),
			};
		}
		if (probe.state === "unavailable") {
			return {
				ok: false,
				path: null,
				baseRef: requestedBaseRef,
				baseCommit: null,
				error: buildWorktreeProbeUnavailableError(worktreePath, probe.message),
			};
		}

		return await withTaskWorktreeSetupLock(context.repoPath, async () => {
			const lockedProbe = await probeTaskWorktree(worktreePath);
			if (lockedProbe.state === "ready") {
				await rememberHealthyWorktreeHead(taskId, requestedBaseRef, lockedProbe.headCommit);
				await syncIgnoredPathsIntoWorktree(context.repoPath, worktreePath);
				const linkedWarning = await restoreLinkedCheckouts({
					repoPath: context.repoPath,
					taskId,
					worktreePath,
				});
				return {
					ok: true,
					path: worktreePath,
					baseRef: requestedBaseRef,
					baseCommit: lockedProbe.headCommit,
					...(linkedWarning ? { warning: linkedWarning } : {}),
				};
			}
			if (lockedProbe.state === "unavailable") {
				return {
					ok: false,
					path: null,
					baseRef: requestedBaseRef,
					baseCommit: null,
					error: buildWorktreeProbeUnavailableError(worktreePath, lockedProbe.message),
				};
			}

			if (!requestedBaseRef) {
				return {
					ok: false,
					path: null,
					baseRef: requestedBaseRef,
					baseCommit: null,
					error: "Task base branch is required for worktree creation.",
				};
			}

			const baseRefResult = await runGit(context.repoPath, [
				"rev-parse",
				"--verify",
				`${requestedBaseRef}^{commit}`,
			]);
			if (!baseRefResult.ok) {
				return {
					ok: false,
					path: null,
					baseRef: requestedBaseRef,
					baseCommit: null,
					error: getWorktreeBaseRefResolutionErrorMessage(
						requestedBaseRef,
						baseRefResult.stderr || baseRefResult.output,
					),
				};
			}
			const requestedBaseCommit = baseRefResult.stdout;

			let rebuiltBrokenWorktree = false;
			let rebuiltWithSavedChanges = false;
			if (lockedProbe.state === "broken") {
				// Capture the broken tree before anything touches it. The directory itself is only
				// renamed aside once its replacement is complete.
				const preserved = await preserveTaskWorktreeState({
					repoPath: context.repoPath,
					taskId,
					baseRef: requestedBaseRef,
					worktreePath,
				});
				rebuiltBrokenWorktree = true;
				rebuiltWithSavedChanges = preserved.patchSaved;
			}

			const storedPatch = await findTaskPatch(taskId);
			const storedState = storedPatch ? null : await readTaskWorktreeState(taskId);
			let baseCommit = storedPatch?.commit ?? storedState?.headCommit ?? requestedBaseCommit;
			const restoringSavedTaskState = baseCommit !== requestedBaseCommit;
			let warning: string | undefined;

			// Build the replacement next to the live path, then promote it. Running
			// `git worktree add` at the final path would remove the previous tree first and hand a
			// running agent a directory that is still being checked out.
			await cleanupStaleSwapDirectories(worktreePath);
			// Stale worktree registrations linger when a remove fails or the process is
			// interrupted; without this `git worktree add` refuses with "missing but already
			// registered".
			await runGit(context.repoPath, ["worktree", "prune"]);
			await mkdir(dirname(worktreePath), { recursive: true });
			const stagingPath = buildSwapStagingPath(worktreePath);
			const addResult = await runGit(context.repoPath, ["worktree", "add", "--detach", stagingPath, baseCommit]);
			if (!addResult.ok) {
				await removeTaskWorktreeInternal(context.repoPath, stagingPath).catch(() => {});
				if (!storedPatch && !storedState) {
					return {
						ok: false,
						path: null,
						baseRef: requestedBaseRef,
						baseCommit: null,
						error: addResult.stderr || addResult.output,
					};
				}

				baseCommit = requestedBaseCommit;
				warning =
					"Could not restore the saved task state onto its original commit. Started from the task base ref instead.";
				await getGitStdout(["worktree", "add", "--detach", stagingPath, baseCommit], context.repoPath);
			}
			// A failure here (submodule update, ignored-path mirroring) discards only the staged
			// tree; the live worktree is still exactly what it was.
			await prepareNewTaskWorktree(context.repoPath, stagingPath);

			const promoted = await promoteStagedWorktree({
				repoPath: context.repoPath,
				worktreePath,
				stagingPath,
				baseCommit,
				storedPatch,
			});
			warning = warning ?? promoted.warning;
			if (promoted.patchApplied && storedPatch) {
				await rm(storedPatch.path, { force: true });
			}
			if (!warning) {
				if (rebuiltBrokenWorktree) {
					warning = restoringSavedTaskState
						? `Kanban rebuilt the task worktree at "${worktreePath}" because it was no longer a valid git worktree. Restored it at the last saved commit ${baseCommit}${rebuiltWithSavedChanges ? " with its saved uncommitted changes" : ""}. ${WORKTREE_REBUILD_RETRY_HINT}`
						: `Kanban rebuilt the task worktree at "${worktreePath}" because it was no longer a valid git worktree. Its previous HEAD and uncommitted changes could not be recovered. ${WORKTREE_REBUILD_RETRY_HINT}`;
				} else if (restoringSavedTaskState) {
					warning = `Restored the task worktree at its last saved commit ${baseCommit}. ${WORKTREE_REBUILD_RETRY_HINT}`;
				}
			}

			const linkedWarning = await restoreLinkedCheckouts({
				repoPath: context.repoPath,
				taskId,
				worktreePath,
			});
			const finalWarning = warning ?? linkedWarning;
			return {
				ok: true,
				path: worktreePath,
				baseRef: requestedBaseRef,
				baseCommit,
				...(finalWarning ? { warning: finalWarning } : {}),
			};
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			ok: false,
			path: null,
			baseRef: options.baseRef.trim(),
			baseCommit: null,
			error: message,
		};
	}
}

export async function deleteTaskWorktree(options: {
	repoPath: string;
	taskId: string;
}): Promise<RuntimeWorktreeDeleteResponse> {
	try {
		const taskId = normalizeTaskIdForWorktreePath(options.taskId);
		const rootPath = getWorktreesBaseRootPath();
		const worktreePath = getTaskWorktreePath(options.repoPath, taskId);
		if (!(await pathExists(worktreePath))) {
			await cleanupStaleSwapDirectories(worktreePath);
			await deleteTaskPatchFiles(taskId);
			await deleteLinkedCheckoutPatchFiles(taskId);
			await deleteTaskWorktreeState(taskId);
			await pruneEmptyParents(rootPath, dirname(worktreePath));
			return {
				ok: true,
				removed: false,
			};
		}

		// Granted checkouts live inside the worktree, so they are captured before it is
		// removed and rebuilt with it. Without this a rebuild silently drops the other
		// repository's commits and uncommitted work.
		const linkedCheckoutGrants = await resolveLinkedCheckoutGrants({
			repoRoot: options.repoPath,
			taskId,
			worktreePath,
		});
		const linkedCheckouts = await captureLinkedCheckoutStates({ taskId, grants: linkedCheckoutGrants });

		// Preservation is best-effort: a corrupted or partially-created worktree
		// (e.g. plain directory, no git init) should still be removed, but the head
		// commit is always recorded when it can be resolved so a later rebuild does
		// not rewind the worktree to the task base ref.
		await preserveTaskWorktreeState({
			repoPath: options.repoPath,
			taskId,
			baseRef: "",
			worktreePath,
			linkedCheckouts,
		});
		for (const grant of linkedCheckoutGrants) {
			await removeLinkedCheckout(grant);
		}
		const removed = await removeTaskWorktreeInternal(options.repoPath, worktreePath);
		await cleanupStaleSwapDirectories(worktreePath);
		await pruneEmptyParents(rootPath, dirname(worktreePath));

		return {
			ok: true,
			removed,
		};
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		return {
			ok: false,
			removed: false,
			error: message,
		};
	}
}

export async function resolveTaskCwd(options: {
	cwd: string;
	taskId: string;
	baseRef: string;
	ensure?: boolean;
}): Promise<string> {
	const context = await loadWorkspaceContext(options.cwd);

	const normalizedBaseRef = options.baseRef.trim();
	if (!normalizedBaseRef) {
		throw new Error("Task base branch is required for task workspace resolution.");
	}

	if (options.ensure) {
		const ensured = await ensureTaskWorktreeIfDoesntExist({
			cwd: options.cwd,
			taskId: options.taskId,
			baseRef: normalizedBaseRef,
		});
		if (!ensured.ok) {
			throw new Error(ensured.error ?? "Worktree setup failed.");
		}
		return ensured.path;
	}

	const worktreePath = getTaskWorktreePath(context.repoPath, options.taskId);
	const probe = await probeTaskWorktree(worktreePath);
	if (probe.state === "ready") {
		return worktreePath;
	}
	if (probe.state === "missing") {
		throw new Error(`Task worktree not found for task "${options.taskId}".`);
	}
	throw new Error(`Task worktree for "${options.taskId}" is not usable: ${probe.message}`);
}

/**
 * Resolve the cwd a task session should run in, creating or repairing the worktree when it is
 * missing or no longer a usable git worktree.
 *
 * Every session start — including a restart of a persisted session — goes through this. Binding
 * a session to a directory that only *exists* (half-built, already removed) is how an agent ends
 * up unable to read files that are there a moment later.
 */
export async function resolveTaskSessionWorktree(options: {
	cwd: string;
	taskId: string;
	baseRef: string;
}): Promise<{ path: string; warning?: string }> {
	try {
		return { path: await resolveTaskCwd({ ...options, ensure: false }) };
	} catch {
		// Missing or unusable: `ensure` rebuilds it losslessly and reports what it did.
	}
	const ensured = await ensureTaskWorktreeIfDoesntExist(options);
	if (!ensured.ok || !ensured.path) {
		throw new Error(ensured.error ?? "Worktree setup failed.");
	}
	return ensured.warning ? { path: ensured.path, warning: ensured.warning } : { path: ensured.path };
}

export async function getTaskWorkspacePathInfo(options: {
	cwd: string;
	taskId: string;
	baseRef: string;
}): Promise<Pick<RuntimeTaskWorkspaceInfoResponse, "taskId" | "path" | "exists" | "baseRef">> {
	const taskId = normalizeTaskIdForWorktreePath(options.taskId);
	const normalizedBaseRef = options.baseRef.trim();
	const repoPath = options.cwd.trim();

	if (!repoPath) {
		throw new Error("Task workspace root is required for task workspace info.");
	}

	if (!normalizedBaseRef) {
		throw new Error("Task base branch is required for task workspace info.");
	}

	const worktreePath = getTaskWorktreePath(repoPath, taskId);
	return {
		taskId,
		path: worktreePath,
		exists: await pathExists(worktreePath),
		baseRef: normalizedBaseRef,
	};
}

export async function getTaskWorkspaceInfo(options: {
	cwd: string;
	taskId: string;
	baseRef: string;
}): Promise<RuntimeTaskWorkspaceInfoResponse> {
	const workspacePathInfo = await getTaskWorkspacePathInfo(options);
	if (!workspacePathInfo.exists) {
		return {
			taskId: workspacePathInfo.taskId,
			path: workspacePathInfo.path,
			exists: false,
			baseRef: workspacePathInfo.baseRef,
			branch: null,
			isDetached: false,
			headCommit: null,
		};
	}

	const headInfo = await readGitHeadInfo(workspacePathInfo.path);
	return {
		taskId: workspacePathInfo.taskId,
		path: workspacePathInfo.path,
		exists: true,
		baseRef: workspacePathInfo.baseRef,
		branch: headInfo.branch,
		isDetached: headInfo.isDetached,
		headCommit: headInfo.headCommit,
	};
}
