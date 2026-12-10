// The one wording for every conflict an agent is asked to resolve.
//
// Two prompts hand an agent a conflicted checkout: the divergence hand-off (a scratch
// worktree) and the task commit prompt (`kanban task land` leaves the rebase paused in the
// task worktree). They differ in where the worktree is, not in what a good resolution looks
// like, and an agent that learned one wording should not have to reconcile the other. Keeping
// the policy here means a conflict teaches the same rule no matter which command surfaced it.
//
// The rule itself comes from behaviour that worked: keep both sides where both sides carry
// intent, and treat the other side's rewrite as the new baseline instead of reverting it.
export const CONFLICT_RESOLUTION_POLICY: readonly string[] = [
	"Keep both the incoming change and the local intent wherever that is possible: both sides usually carry real work (for example both shipped sections of TODO.md / IMPLEMENT.md, or the new tests from the base branch plus yours).",
	"Where the other side rewrote a block, take that version and re-apply your change on top of it. Never revert a rewrite to make a conflict go away.",
	"Never drop one side wholesale, and never resolve a conflict outside the worktree you were given.",
];

/** Render the policy as an indented instruction block for a prompt. */
export function renderConflictResolutionPolicy(indent = ""): string {
	return CONFLICT_RESOLUTION_POLICY.map((line) => `${indent}- ${line}`).join("\n");
}
