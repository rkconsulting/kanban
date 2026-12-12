// The land record as the session summary carries it.
//
// The card's committed/pushed checks belong to Kanban, not to the agent's `GIT_STATUS:` claim: a
// land is something Kanban observed, and the durable land result outlives the summary it was first
// written into. Keeping the mapping in one place is what lets the rebuild path rehydrate it from
// disk instead of losing the checks on a restore from Done.
import type { RuntimeTaskLandResponse, RuntimeTaskLastLand } from "../core/api-contract";

export function toLastLand(result: RuntimeTaskLandResponse, at: number = Date.now()): RuntimeTaskLastLand {
	return {
		outcome: result.outcome,
		pushed: result.pushed,
		committed: result.committed,
		commitId: result.commitId,
		targetBranch: result.targetBranch,
		gitStatus: result.gitStatus,
		message: result.message,
		at,
	};
}
