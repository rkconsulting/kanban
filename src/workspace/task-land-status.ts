// Read-only probe: "what did my land actually do?".
//
// An agent's shell is cut off after 30 seconds, so a land that legitimately takes longer can finish
// with its caller dead: no response, no exit code, no commit id. Re-running `land` to find out is
// not a probe - it takes the repository lock and effectively waits for itself. This answers
// instead, and it must stay free of side effects: no lock is taken and every git command it runs
// only reads.
import { readAheadBehind } from "./base-branch-sync-git";
import { runGit } from "./git-utils";
import { listInFlightLandTaskIds } from "./task-land-inflight";
import { hasPausedIntegration, listConflictFiles, readLandGitStatus } from "./task-land-integration";
import { readTaskLandResult, type TaskLandResultRecord } from "./task-land-result-store";

export type TaskLandGitStatus = "uncommitted" | "committed" | "pushed";

/** Everything the probe observes about the worktree and the last land. */
export interface TaskLandStatusFacts {
	worktreePath: string;
	/** False when the task worktree is gone; every later field is then null/empty. */
	worktreeAvailable: boolean;
	baseRef: string;
	/** The branch a land would push to: the base ref, or the feature branch from `--branch`. */
	targetBranch: string;
	headCommit: string | null;
	aheadOfTarget: number | null;
	behindTarget: number | null;
	dirty: boolean;
	pausedIntegration: boolean;
	conflictFiles: string[];
	/** Task ids whose land is running in this runtime right now. */
	landsInFlight: string[];
	/** The status this worktree's state corresponds to, for the agent's own report. */
	gitStatus: TaskLandGitStatus | null;
	lastResult: TaskLandResultRecord | null;
}

export interface TaskLandStatus extends TaskLandStatusFacts {
	/** One agent-facing sentence: what happened, and what to do about it. */
	message: string;
}

export interface TaskLandStatusOptions {
	taskId: string;
	worktreePath: string;
	baseRef: string;
	/** Set when the caller asked for a feature landing instead of the base ref. */
	targetBranch?: string;
}

function describeLastResult(record: TaskLandResultRecord, targetBranch: string): string {
	const { result } = record;
	switch (result.outcome) {
		case "landed":
			return `The last land finished: ${result.commitId ?? "the task work"} is pushed to ${targetBranch}.`;
		case "nothing-to-do":
			return `The last land finished: ${targetBranch} was already up to date with this worktree.`;
		case "conflicted":
			return `The last land stopped on conflicts (${result.conflictFiles.join(", ") || "see the worktree"}) and was left PAUSED here. Resolve them, 'git add' each one, then run 'kanban task land' again.`;
		case "aborted":
			return "The last land was unwound with --abort; the worktree is back to its own commits.";
		case "no-worktree":
			return "The last land found no worktree, so there was nothing to land.";
		default:
			return `The last land failed at ${result.stage ?? "an unknown step"}: ${result.error ?? result.message}`;
	}
}

function describeStatus(status: TaskLandStatusFacts, taskId: string): string {
	if (!status.worktreeAvailable) {
		return "The task worktree is not available, so there is nothing to check.";
	}
	if (status.landsInFlight.includes(taskId)) {
		return "A land is running for this task right now. It keeps running independently of your shell, so run this again in a moment instead of starting another land.";
	}
	const others = status.landsInFlight.filter((id) => id !== taskId);
	const prefix = status.lastResult
		? describeLastResult(status.lastResult, status.targetBranch)
		: "No land has run for this task in this runtime.";
	const pending = status.pausedIntegration
		? ` The integration is PAUSED in the worktree${status.conflictFiles.length > 0 ? ` on ${status.conflictFiles.join(", ")}` : ""}.`
		: "";
	const busy = others.length > 0 ? ` Another land (${others.join(", ")}) is running for this repository.` : "";
	return `${prefix}${pending}${busy} Report git status '${status.gitStatus ?? "committed"}'.`;
}

export async function probeTaskLandStatus(options: TaskLandStatusOptions): Promise<TaskLandStatus> {
	const targetBranch = options.targetBranch?.trim() || options.baseRef.trim();
	const remoteRef = `origin/${targetBranch}`;
	const head = await runGit(options.worktreePath, ["rev-parse", "--verify", "HEAD"]).catch(() => null);
	const worktreeAvailable = head?.ok === true;
	const base: TaskLandStatusFacts = {
		worktreePath: options.worktreePath,
		worktreeAvailable,
		baseRef: options.baseRef,
		targetBranch,
		headCommit: worktreeAvailable ? head?.stdout || null : null,
		aheadOfTarget: null,
		behindTarget: null,
		dirty: false,
		pausedIntegration: false,
		conflictFiles: [],
		landsInFlight: listInFlightLandTaskIds(),
		gitStatus: null,
		lastResult: await readTaskLandResult(options.taskId),
	};
	if (!worktreeAvailable) {
		return { ...base, message: describeStatus(base, options.taskId) };
	}

	const status = await runGit(options.worktreePath, ["status", "--porcelain"]).catch(() => null);
	const aheadBehind = await readAheadBehind(options.worktreePath, remoteRef).catch(() => null);
	const pausedIntegration = await hasPausedIntegration(options.worktreePath).catch(() => false);
	const probed: TaskLandStatusFacts = {
		...base,
		aheadOfTarget: aheadBehind?.ahead ?? null,
		behindTarget: aheadBehind?.behind ?? null,
		dirty: status?.ok === true && status.stdout.length > 0,
		pausedIntegration,
		conflictFiles: pausedIntegration ? await listConflictFiles(options.worktreePath).catch(() => []) : [],
		gitStatus: await readLandGitStatus(options.worktreePath, remoteRef).catch(() => null),
	};
	return { ...probed, message: describeStatus(probed, options.taskId) };
}
