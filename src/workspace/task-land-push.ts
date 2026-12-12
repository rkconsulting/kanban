// The push half of a land: integrate `origin/<target>` into the task worktree, then push, retrying
// once when another task landed in between.
//
// It lives apart from `task-land.ts` because a land is a long, many-stage operation and that file
// would otherwise carry every stage. The caller keeps ownership of the response shape; this module
// only answers what happened at the push stage.
import { runGit } from "./git-utils";
import {
	integrateOntoOriginBase,
	type TaskLandIntegrationDeps,
	type TaskLandIntegrationResult,
} from "./task-land-integration";
import type { TaskLandProgressReporter } from "./task-land-progress";

const MAX_PUSH_ATTEMPTS = 2;

export type TaskLandPushOutcome =
	| { kind: "pushed"; rebased: boolean }
	| { kind: "conflict"; integrated: TaskLandIntegrationResult; rebased: boolean }
	| { kind: "failed"; lastError?: string; rebased: boolean };

/** git reports a lost race as a non-fast-forward rejection; anything else is a real failure. */
function isNonFastForwardRejection(output: string): boolean {
	const text = output.toLowerCase();
	return text.includes("non-fast-forward") || text.includes("fetch first") || text.includes("rejected");
}

export interface PushTaskWorkOptions {
	worktreePath: string;
	targetBranch: string;
	autoRebase: boolean;
	deps?: TaskLandIntegrationDeps;
	progress: TaskLandProgressReporter;
}

export async function pushTaskWork(options: PushTaskWorkOptions): Promise<TaskLandPushOutcome> {
	let rebased = false;
	let lastError: string | undefined;
	for (let attempt = 1; attempt <= MAX_PUSH_ATTEMPTS; attempt += 1) {
		if (options.autoRebase) {
			options.progress.emit("integrate", `integrating origin/${options.targetBranch}`);
			const integrated = await integrateOntoOriginBase({
				worktreePath: options.worktreePath,
				baseRef: options.targetBranch,
				...(options.deps ? { deps: options.deps } : {}),
			});
			rebased = rebased || integrated.rebased;
			if (integrated.status === "failed" || integrated.status === "conflicted") {
				return { kind: "conflict", integrated, rebased };
			}
		}
		options.progress.emit("push", `pushing to ${options.targetBranch}`);
		const push = await runGit(options.worktreePath, ["push", "origin", `HEAD:refs/heads/${options.targetBranch}`]);
		if (push.ok) {
			return { kind: "pushed", rebased };
		}
		lastError = push.stderr || push.output || push.error || undefined;
		// Another task can land between our fetch and our push. One more integration round is enough
		// to win that race; anything else is a real rejection.
		if (!options.autoRebase || !isNonFastForwardRejection(push.output)) {
			break;
		}
	}
	return { kind: "failed", ...(lastError ? { lastError } : {}), rebased };
}
