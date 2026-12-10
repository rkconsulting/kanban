// Default prompt for the agent-assisted branch reconciliation hand-off.
//
// Kanban has already started the rebase in a throwaway worktree and stopped on the
// conflicts, so the agent's whole job is resolving them there and continuing. The
// prompt names the scratch path explicitly and forbids every other checkout, because
// it is safe to paste into any agent session only if it can never reach the user's
// working copy.
//
// The resolution policy is shared with the task-land prompt
// (`src/prompts/conflict-resolution-policy.ts`) so both conflict paths teach one rule.
import { renderConflictResolutionPolicy } from "../prompts/conflict-resolution-policy";

export const DEFAULT_RESOLVE_DIVERGENCE_PROMPT_TEMPLATE = `Resolve a git rebase conflict for {{base_ref}} in a scratch worktree.

- Scratch worktree: {{worktree_path}} (detached HEAD, already mid-rebase)
- Branch being reconciled: {{base_ref}}
- Conflicted files: {{conflict_files}}

Rules:
- Work ONLY inside {{worktree_path}}. Never run git in any other directory: the user's checkout and every other worktree are off limits, even to inspect them.
- Never run git push, git checkout, git switch, git reset --hard, git stash, or git clean.
- Never edit a file outside {{worktree_path}}.
${renderConflictResolutionPolicy()}

Steps:
1. Open each conflicted file and resolve the markers (<<<<<<<, =======, >>>>>>>).
2. After each file: git -C {{worktree_path}} add <path>
3. When every conflict is resolved: git -C {{worktree_path}} rebase --continue
   Repeat steps 1-3 if a later commit conflicts too.
4. Stop once \`git -C {{worktree_path}} status\` reports a clean tree with no rebase in progress.

Report:
- Each file you resolved, and how you resolved it
- The final \`git -C {{worktree_path}} rev-parse HEAD\`
- Anything you were unsure about`;
