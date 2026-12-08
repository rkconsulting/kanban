import { mkdir, readdir, rm } from "node:fs/promises";
import { dirname, join } from "node:path";
import { loadProjectWorktreeSetupCommand } from "../config/project-worktree-config";
import type {
	RuntimeTaskWorkspaceInfoResponse,
	RuntimeWorktreeDeleteResponse,
	RuntimeWorktreeEnsureResponse,
	RuntimeWorktreeSetupSummary,
} from "../core/api-contract";
import { reportRuntimeWarning } from "../core/runtime-logger";
import { type LockRequest, lockedFileSystem } from "../fs/locked-file-system";
import { getTaskWorktreesHomePath, loadWorkspaceContext } from "../state/workspace-state";
import { readInProgressGitOperation } from "./base-branch-reconcile";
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
import {
	buildWorktreeMirrorWarning,
	syncIgnoredPathsIntoWorktree,
	type WorktreeMirrorReport,
} from "./worktree-dependency-mirror";
import { applyTaskPatch, captureTaskPatch, deleteTaskPatchFiles, findTaskPatch } from "./worktree-patch";
import { detectWorktreeSetupCommand, runWorktreeSetupCommand } from "./worktree-setup-command";

const KANBAN_TASK_WORKTREE_SETUP_LOCKFILE_NAME = "kanban-task-worktree-setup.lock";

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

export function getTaskWorktreePath(repoPath: string, taskId: string): string {
	const workspaceLabel = getWorkspaceFolderLabelForWorktreePath(repoPath);
	return join(getWorktreesRootPath(taskId), workspaceLabel);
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

async function initializeSubmodulesIfNeeded(worktreePath: string): Promise<void> {
	if (!(await worktreeHasConfiguredSubmodules(worktreePath))) {
		return;
	}

	await getGitStdout(["submodule", "update", "--init", "--recursive"], worktreePath);
}

async function runWorktreeSetup(
	repoPath: string,
	worktreePath: string,
): Promise<{ report: WorktreeMirrorReport; setup?: RuntimeWorktreeSetupSummary }> {
	const setupCommand = await loadProjectWorktreeSetupCommand(repoPath);
	const report = await syncIgnoredPathsIntoWorktree({
		repoPath,
		worktreePath,
		dependenciesProvisionedBySetupCommand: Boolean(setupCommand),
		// A hardlink clone shares inodes with the base checkout, so keep the
		// isolated copy path when a setup command will write dependency files.
		allowHardlink: !setupCommand,
	});

	if (!setupCommand) {
		const suggestion = report.dependencyPathsFound.length === 0 ? await detectWorktreeSetupCommand(repoPath) : null;
		if (suggestion) {
			report.notes.push(
				`No dependency directories were found in the base checkout. Set a worktree setup command in Kanban settings to provision them automatically (suggested: \`${suggestion.command}\`).`,
			);
		}
		return { report };
	}

	const result = await runWorktreeSetupCommand({
		command: setupCommand.command,
		cwd: worktreePath,
		...(setupCommand.timeoutMs ? { timeoutMs: setupCommand.timeoutMs } : {}),
	});
	if (!result.ok) {
		const reason = result.timedOut ? `timed out after ${result.durationMs}ms` : `exited with code ${result.exitCode}`;
		report.notes.push(`Worktree setup command \`${setupCommand.command}\` ${reason}.`);
		reportRuntimeWarning(`Worktree setup command failed in ${worktreePath}: ${result.output}`);
	}

	return {
		report,
		setup: {
			command: setupCommand.command,
			status: result.ok ? "succeeded" : "failed",
			...(result.output ? { output: result.output } : {}),
		},
	};
}

async function prepareNewTaskWorktree(
	repoPath: string,
	worktreePath: string,
): Promise<{ report: WorktreeMirrorReport; setup?: RuntimeWorktreeSetupSummary }> {
	try {
		await initializeSubmodulesIfNeeded(worktreePath);
		return await runWorktreeSetup(repoPath, worktreePath);
	} catch (error) {
		await removeTaskWorktreeInternal(repoPath, worktreePath).catch(() => {});
		throw error;
	}
}

async function refreshExistingWorktreeIgnoredPaths(repoPath: string, worktreePath: string): Promise<void> {
	// Existing worktrees are normally provisioned already, so everything that
	// exists is skipped quickly. Failures must not block task start.
	try {
		await syncIgnoredPathsIntoWorktree({ repoPath, worktreePath });
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		reportRuntimeWarning(`Could not refresh ignored paths in ${worktreePath}: ${message}`);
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
			await refreshExistingWorktreeIgnoredPaths(context.repoPath, worktreePath);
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
				await refreshExistingWorktreeIgnoredPaths(context.repoPath, worktreePath);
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
			const prepared = await prepareNewTaskWorktree(context.repoPath, stagingPath);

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
			const provisioningWarning = [buildWorktreeMirrorWarning(prepared.report), ...prepared.report.notes]
				.filter(Boolean)
				.join(" ");
			const finalWarning = [warning, linkedWarning, provisioningWarning].filter(Boolean).join(" ") || undefined;
			return {
				ok: true,
				path: worktreePath,
				baseRef: requestedBaseRef,
				baseCommit,
				...(finalWarning ? { warning: finalWarning } : {}),
				...(prepared.report.mirrored.length > 0 || prepared.report.skipped.length > 0
					? {
							mirroring: {
								mirrored: prepared.report.mirrored,
								skipped: prepared.report.skipped,
							},
						}
					: {}),
				...(prepared.setup ? { setup: prepared.setup } : {}),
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
		// A paused integration leaves HEAD on the commit being replayed, so recording it would
		// rebuild the worktree on somebody else's commit and rewind the task's own work. Unwind
		// it first: `rebase --abort` restores the HEAD the task had before the rebase started.
		if ((await readInProgressGitOperation(worktreePath)) === "rebase") {
			await runGit(worktreePath, ["rebase", "--abort"]);
		}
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
