/**
 * Previously shipped commit/PR prompt defaults.
 *
 * The oldest generation told the agent to check out the base ref inside its own task worktree.
 * Doing that rewound the worktree HEAD (and its files) and silently dropped in-progress task
 * work. The next one named the task commit `C` and told the agent to "publish" it, which had
 * agents reporting `C = <hash>` assignments and calling a bare local commit "published".
 *
 * Any config still holding one of these verbatim is migrated to the current default on load; a
 * prompt the user edited is left alone.
 */
import { renderConflictResolutionPolicy } from "../prompts/conflict-resolution-policy";

export const LEGACY_DEFAULT_COMMIT_PROMPT_TEMPLATES: readonly string[] = [
	// Banned `git fetch` alongside the verbs that move a branch, which read as "you may not look at
	// what landed on origin" and left an agent blind to a sibling task's work. A fetch moves no
	// HEAD and no working tree, so the current default grants it (with bounds) and keeps the
	// integration and the push with the land.
	`You are in a task worktree on a detached HEAD. Land the task work with the \`task_land\` tool.

Hard rules:
- Write the commit message yourself: an imperative subject line that says what changed, plus a short body only when the change needs one. Kanban never invents it, so a message that means something is part of the task.
- Land with the \`task_land\` tool, run from this worktree. It keeps an existing commit as it is, commits anything you left uncommitted (running the repository's own hooks), integrates {{base_ref}} from origin into this worktree when that branch has moved, pushes the result, and fast-forwards the user's local checkout for you.
- A successful landing ends your turn: the sections you passed are the report the user reads, and the card moves to Review for a human. There is nothing to summarise afterwards and no need to call \`task_land\` again. A landing that FAILS is the case where you get the turn back — that is what its \`stage\`, \`error\` and \`outputTail\` are for.
- Pass the four human-facing sections with the call, in your own words: \`headline\` (one line), \`subtitle\` (one or two lines), \`whatChanged\` (what you changed and why), \`nextSteps\` (what the operator might do next if this lands; \`none\` is allowed) and \`acceptance\` (how a reviewer can tell the work is done). They describe the work, so they are written before the outcome is known.
- The tool has no 30-second shell limit: a repository whose pre-commit checks take minutes is normal. Do not run \`git commit\` or \`kanban task land\` in your shell instead.
- Landing from this worktree is not a perimeter violation: Kanban does the base-ref work, which is exactly why you do not do it by hand.
- Never run git checkout, git switch, git reset, git stash, git clean, git rebase, git merge, git fetch or git push by hand. {{base_ref}} is the user's checkout; only Kanban moves it, because it holds a lock and recovers safely. Doing it by hand causes conflicts and can lose work.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Call \`task_land\` with \`message\` and the four sections.
   - If it reports 'conflicted', that is the normal case when another task landed first: the rebase is PAUSED in this worktree, nothing was lost and nothing was pushed. Resolve every file it listed in \`conflictFiles\` here (its message lists them too).
${renderConflictResolutionPolicy("     ")}
     Run 'git add <file>' for each resolved file, then call \`task_land\` again: it resumes the integration and pushes. Never run 'git rebase --abort' and never rebuild the task branch.
   - If it reports an index.lock error, Kanban's own git polling is probably holding it. Wait a few seconds and retry once. Never delete the lock file, and never bypass hooks with --no-verify.
   - If it reports 'failed', read its 'stage' and 'error' fields (and 'outputTail'): they name the step that stopped. Fix the cause and call it again once; otherwise stop, report the exact error, and mark the task blocked. Do not loop on the same command.
   - If it reports 'aborted', a paused integration was unwound and the worktree is back to its own commits; nothing else is needed.
   - Without a \`task_land\` tool (a CLI agent outside Cline), use 'kanban task land --message "<your subject>"'. A 'Command timed out after 30000ms' line is expected there, not a failure: the land keeps running inside Kanban. Do not re-run it. Do not mark the task blocked because of it; run 'kanban task land --status' once and report from what it says. Never bypass hooks with --no-verify.
2. Only for that shell path (no \`task_land\` tool): report one short line each, taking the ids from 'kanban task land --status':
   - Commit: the commit id the land created, as a bare hash
   - Pushed: the final commit id on {{base_ref}}
   - Local {{base_ref}} checkout: fast-forwarded, skipped, or absent
   - Follow-up: anything a human still has to do, or "none"`,
	// Ended the turn only after the agent wrote a summary of the land, which cost a model turn to
	// restate the four sections it had already passed as tool arguments. A successful land now ends
	// the run itself (`completesRun`); a failed one hands the turn back with `stage`/`error`.
	`You are in a task worktree on a detached HEAD. Land the task work with the \`task_land\` tool, then report what it returned.

Hard rules:
- Write the commit message yourself: an imperative subject line that says what changed, plus a short body only when the change needs one. Kanban never invents it, so a message that means something is part of the task.
- Land with the \`task_land\` tool, run from this worktree. It keeps an existing commit as it is, commits anything you left uncommitted (running the repository's own hooks), integrates {{base_ref}} from origin into this worktree when that branch has moved, pushes the result, and fast-forwards the user's local checkout for you.
- Pass the four human-facing sections with the call, in your own words: \`headline\` (one line), \`subtitle\` (one or two lines), \`whatChanged\` (what you changed and why), \`nextSteps\` (what the operator might do next if this lands; \`none\` is allowed) and \`acceptance\` (how a reviewer can tell the work is done). They describe the work, so they are written before the outcome is known.
- The tool has no 30-second shell limit: a repository whose pre-commit checks take minutes is normal. Do not run \`git commit\` or \`kanban task land\` in your shell instead.
- Landing from this worktree is not a perimeter violation: Kanban does the base-ref work, which is exactly why you do not do it by hand.
- Never run git checkout, git switch, git reset, git stash, git clean, git rebase, git merge, git fetch or git push by hand. {{base_ref}} is the user's checkout; only Kanban moves it, because it holds a lock and recovers safely. Doing it by hand causes conflicts and can lose work.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Call \`task_land\` with \`message\` and the four sections.
   - If it reports 'conflicted', that is the normal case when another task landed first: the rebase is PAUSED in this worktree, nothing was lost and nothing was pushed. Resolve every file it listed in \`conflictFiles\` here (its message lists them too).
${renderConflictResolutionPolicy("     ")}
     Run 'git add <file>' for each resolved file, then call \`task_land\` again: it resumes the integration and pushes. Never run 'git rebase --abort' and never rebuild the task branch.
   - If it reports an index.lock error, Kanban's own git polling is probably holding it. Wait a few seconds and retry once. Never delete the lock file, and never bypass hooks with --no-verify.
   - If it reports 'failed', read its 'stage' and 'error' fields (and 'outputTail'): they name the step that stopped. Fix the cause and call it again once; otherwise stop, report the exact error, and mark the task blocked. Do not loop on the same command.
   - Without a \`task_land\` tool (a CLI agent outside Cline), use 'kanban task land --message "<your subject>"'. A 'Command timed out after 30000ms' line is expected there, not a failure: the land keeps running inside Kanban. Do not re-run it. Do not mark the task blocked because of it; run 'kanban task land --status' once and report from what it says. Never bypass hooks with --no-verify.
   - If it reports 'aborted', a paused integration was unwound and the worktree is back to its own commits; nothing else is needed.
2. Report, one short line each (take the ids from the \`task_land\` result, or from 'kanban task land --status' when you had to use the shell command):
   - Commit: the commit id you created, as the bare hash the land returned as commitId
   - Pushed: the final commit id on {{base_ref}}
   - Local {{base_ref}} checkout: fast-forwarded, skipped, or absent
   - Follow-up: anything a human still has to do, or "none"
`,
	// Taught the flow as `kanban task land` from a shell, which cannot survive the 30-second
	// command budget once a repository's pre-commit checks take minutes. The current default lands
	// through the `task_land` tool, which the runtime executes without a timer, and asks for the
	// four human-facing sections at the same time.
	`You are in a task worktree on a detached HEAD. Commit the task work yourself, land it with Kanban's own tool, then report the result.

Hard rules:
- Write the commit message yourself: an imperative subject line that says what changed, plus a short body only when the change needs one. Kanban never invents it, so a message that means something is part of the task.
- Land with 'kanban task land --message "<your subject>"', run from this worktree. It keeps your commit as it is, commits anything you left uncommitted under that message, integrates {{base_ref}} from origin into this worktree when that branch has moved, pushes the result, and fast-forwards the user's local checkout for you.
- Landing from this worktree is not a perimeter violation: Kanban does the base-ref work, which is exactly why you do not do it by hand.
- Never run git checkout, git switch, git reset, git stash, git clean, git rebase, git merge, git fetch or git push by hand. {{base_ref}} is the user's checkout; only Kanban moves it, because it holds a lock and recovers safely. Doing it by hand causes conflicts and can lose work.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Commit the pending changes in this worktree, then run 'kanban task land --message "<your subject>"'.
   - If your shell reports that the command timed out (for example 'Command timed out after 30000ms'), that is your shell's own 30-second limit, NOT a land failure and NOT a 'failed' outcome: the land keeps running inside Kanban after your caller is gone, and it usually finishes. Do not mark the task blocked because of it, and do not conclude the work was not pushed. Wait a moment, then run 'kanban task land --status' to see what actually happened and report from that.
   - If it reports an index.lock error, Kanban's own background git polling is probably holding it. Wait a few seconds and retry, up to a few times. Never delete the lock file, and never bypass the commit with --no-verify to get around it.
   - If it reports 'conflicted', that is the normal case when another task landed first: the rebase is PAUSED in this worktree, nothing was lost and nothing was pushed. Resolve every file it listed here (its message lists them too).
${renderConflictResolutionPolicy("     ")}
     Run 'git add <file>' for each resolved file, then run 'kanban task land' again: it resumes the integration and pushes. Never run 'git rebase --abort' and never rebuild the task branch.
   - If it reports 'failed', read its 'stage' and 'error' fields: they name the step that stopped (commit, fetch, integrate, or push). Retry once when that is an index.lock clash; otherwise stop, report the exact error, and mark the task blocked. Do not loop on the same command.
   - If it reports 'aborted', a paused integration was unwound and the worktree is back to its own commits; nothing else is needed.
2. Report, one short line each (take the ids from 'kanban task land', or from 'kanban task land --status' when that call was cut off):
   - Commit: the commit id you created, as the bare hash that 'kanban task land' printed as commitId
   - Pushed: the final commit id on {{base_ref}}
   - Local {{base_ref}} checkout: fast-forwarded, skipped, or absent
   - Follow-up: anything a human still has to do, or "none"
`,
	// Described the paused-rebase loop only in passing and left Kanban to invent the commit
	// message. The current default asks the agent to commit with its own message, passes it to
	// `kanban task land --message`, names the paused rebase explicitly, and shares its resolution
	// policy with the divergence hand-off.
	`You are in a task worktree on a detached HEAD. Land the task work with Kanban's own tool, then report the result.

Hard rules:
- Land with 'kanban task land', run from this worktree. It commits the pending changes, integrates {{base_ref}} from origin into this worktree when that branch has moved, pushes the result, and fast-forwards the user's local checkout for you.
- Landing from this worktree is not a perimeter violation: Kanban does the base-ref work, which is exactly why you do not do it by hand.
- Never run git checkout, git switch, git reset, git stash, git clean, git rebase, git merge, git fetch or git push by hand. {{base_ref}} is the user's checkout; only Kanban moves it, because it holds a lock and recovers safely. Doing it by hand causes conflicts and can lose work.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Run 'kanban task land' in this worktree.
   - If it reports an index.lock error, Kanban's own background git polling is probably holding it. Wait a few seconds and retry, up to a few times. Never delete the lock file, and never bypass the commit with --no-verify to get around it.
   - If it reports 'conflicted', the base branch has changes that overlap this work. Resolve every file it listed in this worktree, run 'git add <file>' for each, then run 'kanban task land' again: it resumes the integration and pushes.
   - If it reports 'aborted', a paused integration was unwound and the worktree is back to its own commits; nothing else is needed.
2. Report, one short line each:
   - Commit: the commit id you created, as the bare hash that 'kanban task land' printed as commitId
   - Pushed: the final commit id on {{base_ref}}
   - Local {{base_ref}} checkout: fast-forwarded, skipped, or absent
   - Follow-up: anything a human still has to do, or "none"
`,
	// Told the agent to re-run `kanban task land` when the push was rejected because the base
	// branch had moved. Nothing about a retry changes HEAD, so that advice could only ever
	// fail again; land now integrates the base branch itself.
	`You are in a task worktree on a detached HEAD. Land the task work with Kanban's own tool, then report the result.

Hard rules:
- Land with 'kanban task land', run from this worktree. It commits the pending changes, pushes the commit to {{base_ref}}, and fast-forwards the user's local checkout for you.
- Never run git checkout, git switch, git reset, git stash, git clean, git push or git merge against a base-branch checkout by hand. {{base_ref}} is the user's checkout; only Kanban moves it, because it holds a lock and recovers safely. Doing it by hand causes conflicts and can lose work.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Run 'kanban task land' in this worktree.
   - If it reports an index.lock error, Kanban's own background git polling is probably holding it. Wait a few seconds and retry, up to a few times. Never delete the lock file, and never bypass the commit with --no-verify to get around it.
   - If it reports that the push was rejected because {{base_ref}} moved, run it once more; Kanban pushes the current worktree HEAD.
2. Report, one short line each:
   - Commit: the commit id you created, as the bare hash that 'kanban task land' printed as commitId
   - Pushed: the final commit id on {{base_ref}}
   - Local {{base_ref}} checkout: fast-forwarded, skipped, or absent
   - Follow-up: anything a human still has to do, or "none"
`,
	`You are in a worktree on a detached HEAD. When you are finished with the task, commit the working changes onto {{base_ref}}.

- Do not run destructive commands: git reset --hard, git clean -fdx, git worktree remove, rm/mv on repository paths.
- Do not edit files outside git workflows unless required for conflict resolution.
- Preserve any pre-existing user uncommitted changes in the base worktree.

Steps:
1. In the current task worktree, stage and create a commit for the pending task changes.
2. Find where {{base_ref}} is checked out:
   - Run: git worktree list --porcelain
   - If branch {{base_ref}} is checked out in path P, use that P.
   - If not checked out anywhere, use current worktree as P by checking out {{base_ref}} there.
3. In P, verify current branch is {{base_ref}}.
4. If P has uncommitted changes, stash them: git -C P stash push -u -m "kanban-pre-cherry-pick"
5. Cherry-pick the task commit into P. If this fails because .git/index.lock exists, wait briefly for any active git process to finish. If the lock remains and no git process is active, treat the lock as stale, remove it, and retry.
6. If cherry-pick conflicts, resolve carefully, preserving both the intended task changes and existing user edits.
7. If step 4 created a new stash entry, restore that stash with: git -C P stash pop <stash-ref>
8. If stash pop conflicts, resolve them while preserving pre-existing user edits.
9. Report:
   - Final commit hash
   - Final commit message
   - Whether stash was used
   - Whether conflicts were resolved
   - Any remaining manual follow-up needed`,
	`You are in a task worktree on a detached HEAD. Commit the task work here, then land that commit on {{base_ref}}.

Hard rules:
- Never run git checkout, git switch, git reset, git stash, or git clean in this worktree. This directory is the live working copy of a running Kanban task: moving its HEAD silently rewinds files and destroys in-progress work.
- Do not run destructive commands anywhere: no git reset --hard, no git clean -fdx, no git worktree remove on other worktrees, no rm/mv of repository paths.
- Never force-push and never rewrite published history.
- Never leave this worktree on a branch, and never cherry-pick into another worktree's working copy.

Steps:
1. In this worktree, stage and create a commit for the pending task changes. Record the commit hash C.
2. Publish C onto {{base_ref}}:
   - git fetch origin
   - git push origin C:refs/heads/{{base_ref}}
   - If the push is rejected as non-fast-forward, land it from a scratch checkout instead of re-pointing this worktree:
     - git worktree add --detach ../kanban-commit-<unique> origin/{{base_ref}}
     - git -C ../kanban-commit-<unique> cherry-pick C
     - git -C ../kanban-commit-<unique> push origin HEAD:refs/heads/{{base_ref}}
     - git worktree remove --force ../kanban-commit-<unique>
     - Resolve any conflicts in that scratch checkout, never in this worktree.
3. If the local {{base_ref}} branch is behind origin, fast-forward it only where it is already checked out and clean:
   - git worktree list --porcelain to find the checkout path P of {{base_ref}} (never this worktree)
   - git -C P status --porcelain
   - If that output is empty: git -C P merge --ff-only origin/{{base_ref}}
   - If it is not empty, leave P alone and report that it still needs git pull --ff-only.
4. Report:
   - Task commit hash C
   - Final commit hash on {{base_ref}} and whether it was pushed directly or cherry-picked
   - Whether the local {{base_ref}} checkout was fast-forwarded, skipped, or absent
   - Any remaining manual follow-up needed`,
	`You are in a task worktree on a detached HEAD. Commit the task work here, then land that commit on {{base_ref}}.

Hard rules:
- Never run git checkout, git switch, git reset, git stash, or git clean in this worktree. This directory is the live working copy of a running Kanban task: moving its HEAD silently rewinds files and destroys in-progress work.
- Do not run destructive commands anywhere: no git reset --hard, no git clean -fdx, no git worktree remove on other worktrees, no rm/mv of repository paths.
- Never force-push and never rewrite published history.
- Never leave this worktree on a branch, and never cherry-pick into another worktree's working copy.

Steps:
1. In this worktree, stage and create a commit for the pending task changes. Record the commit hash C.
   - If git refuses because index.lock already exists (.git/index.lock, or .git/worktrees/<id>/index.lock in a worktree), Kanban's own background git polling is probably holding it. Wait a few seconds and retry, up to a few times. Never delete the lock file, and never bypass the commit with --no-verify to get around it.
2. Publish C onto {{base_ref}}:
   - git fetch origin
   - git push origin C:refs/heads/{{base_ref}}
   - If the push is rejected as non-fast-forward, land it from a scratch checkout instead of re-pointing this worktree:
     - git worktree add --detach ../kanban-commit-<unique> origin/{{base_ref}}
     - git -C ../kanban-commit-<unique> cherry-pick C
     - git -C ../kanban-commit-<unique> push origin HEAD:refs/heads/{{base_ref}}
     - git worktree remove --force ../kanban-commit-<unique>
     - Resolve any conflicts in that scratch checkout, never in this worktree.
3. If the local {{base_ref}} branch is behind origin, fast-forward it only where it is already checked out and clean:
   - git worktree list --porcelain to find the checkout path P of {{base_ref}} (never this worktree)
   - git -C P status --porcelain
   - If that output is empty: git -C P merge --ff-only origin/{{base_ref}}
   - If it is not empty, leave P alone and report that it still needs git pull --ff-only.
4. Report:
   - Task commit hash C
   - Final commit hash on {{base_ref}} and whether it was pushed directly or cherry-picked
   - Whether the local {{base_ref}} checkout was fast-forwarded, skipped, or absent
   - Any remaining manual follow-up needed`,
	`You are in a task worktree on a detached HEAD. Commit the task work here, then push that commit to {{base_ref}}.

Hard rules:
- Never run git checkout, git switch, git reset, git stash, or git clean in this worktree. This directory is the live working copy of a running Kanban task: moving its HEAD silently rewinds files and destroys in-progress work.
- Do not run destructive commands anywhere: no git reset --hard, no git clean -fdx, no git worktree remove on other worktrees, no rm/mv of repository paths.
- Never force-push and never rewrite history that is already pushed.
- Never leave this worktree on a branch, and never cherry-pick into another worktree's working copy.

Steps:
1. In this worktree, stage and create a commit for the pending task changes, then read the commit id with \`git rev-parse HEAD\`. Use that hash directly; never rename it into a variable of your own.
   - If git refuses because index.lock already exists (.git/index.lock, or .git/worktrees/<id>/index.lock in a worktree), Kanban's own background git polling is probably holding it. Wait a few seconds and retry, up to a few times. Never delete the lock file, and never bypass the commit with --no-verify to get around it.
2. Push the commit to {{base_ref}}:
   - git fetch origin
   - git push origin <commit id>:refs/heads/{{base_ref}}
   - If the push is rejected as non-fast-forward, land it from a scratch checkout instead of re-pointing this worktree:
     - git worktree add --detach ../kanban-commit-<unique> origin/{{base_ref}}
     - git -C ../kanban-commit-<unique> cherry-pick <commit id>
     - git -C ../kanban-commit-<unique> push origin HEAD:refs/heads/{{base_ref}}
     - git worktree remove --force ../kanban-commit-<unique>
     - Resolve any conflicts in that scratch checkout, never in this worktree.
3. If the local {{base_ref}} branch is behind origin, fast-forward it only where it is already checked out and clean:
   - git worktree list --porcelain to find the checkout path P of {{base_ref}} (never this worktree)
   - git -C P status --porcelain
   - If that output is empty: git -C P merge --ff-only origin/{{base_ref}}
   - If it is not empty, leave P alone and report that it still needs git pull --ff-only.
4. Report, one short line each:
   - Commit: the commit id you created, as the bare hash
   - Pushed: the final commit id on {{base_ref}}, and whether it went in directly or via cherry-pick
   - Local {{base_ref}} checkout: fast-forwarded, skipped, or absent
   - Follow-up: anything a human still has to do, or "none"`,
	// Said nothing about the shell's own 30-second cut-off, so a land that outlived its caller read
	// as a failure and agents reported the task blocked after work that had actually been pushed.
	`You are in a task worktree on a detached HEAD. Commit the task work yourself, land it with Kanban's own tool, then report the result.

Hard rules:
- Write the commit message yourself: an imperative subject line that says what changed, plus a short body only when the change needs one. Kanban never invents it, so a message that means something is part of the task.
- Land with 'kanban task land --message "<your subject>"', run from this worktree. It keeps your commit as it is, commits anything you left uncommitted under that message, integrates {{base_ref}} from origin into this worktree when that branch has moved, pushes the result, and fast-forwards the user's local checkout for you.
- Landing from this worktree is not a perimeter violation: Kanban does the base-ref work, which is exactly why you do not do it by hand.
- Never run git checkout, git switch, git reset, git stash, git clean, git rebase, git merge, git fetch or git push by hand. {{base_ref}} is the user's checkout; only Kanban moves it, because it holds a lock and recovers safely. Doing it by hand causes conflicts and can lose work.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Commit the pending changes in this worktree, then run 'kanban task land --message "<your subject>"'.
   - If it reports an index.lock error, Kanban's own background git polling is probably holding it. Wait a few seconds and retry, up to a few times. Never delete the lock file, and never bypass the commit with --no-verify to get around it.
   - If it reports 'conflicted', that is the normal case when another task landed first: the rebase is PAUSED in this worktree, nothing was lost and nothing was pushed. Resolve every file it listed here (its message lists them too).
${renderConflictResolutionPolicy("     ")}
     Run 'git add <file>' for each resolved file, then run 'kanban task land' again: it resumes the integration and pushes. Never run 'git rebase --abort' and never rebuild the task branch.
   - If it reports 'failed', read its 'stage' and 'error' fields: they name the step that stopped (commit, fetch, integrate, or push). Retry once when that is an index.lock clash; otherwise stop, report the exact error, and mark the task blocked. Do not loop on the same command.
   - If it reports 'aborted', a paused integration was unwound and the worktree is back to its own commits; nothing else is needed.
2. Report, one short line each:
   - Commit: the commit id you created, as the bare hash that 'kanban task land' printed as commitId
   - Pushed: the final commit id on {{base_ref}}
   - Local {{base_ref}} checkout: fast-forwarded, skipped, or absent
   - Follow-up: anything a human still has to do, or "none"
`,
];

export const LEGACY_DEFAULT_FEATURE_PROMPT_TEMPLATES: readonly string[] = [
	// Landed first and documented afterwards, which relied on a second turn after the land. The land
	// now ends the turn when it succeeds, so the current default finishes the documentation and the
	// version bump before the single landing.
	`You are in a task worktree on a detached HEAD. Land this task's work on a NEW feature branch instead of {{base_ref}}.

Why: {{base_ref}} is the user's integration branch. This change has to arrive as a reviewable feature branch, so {{base_ref}} and the user's checkout of it must stay untouched.

Hard rules:
- Do not commit or push to {{base_ref}} for this work.
- Never run git checkout, git switch, git reset, git stash or git clean in this worktree, and never check out {{base_ref}} here.
- Land with 'kanban task land --branch <branch-name>', run from this worktree. It commits the pending changes and pushes that commit to the new branch, and it leaves {{base_ref}} and the local checkout untouched.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Choose the branch name.
   - Follow the repository's own convention: look at the existing remote branches (git branch -r) and reuse its prefixes (feature/, feat/, fix/, kanban/...).
   - When nothing is visible, use feature/<short-kebab-slug>. The slug names the feature, not the task id.
2. Call the \`task_land\` tool with \`branch: "<branch-name>"\`, \`message\` and the four sections. It commits and pushes to that branch and leaves {{base_ref}} and the local checkout untouched. Without the tool, run 'kanban task land --branch <branch-name>' in this worktree.
   - If your shell reports that the command timed out (for example 'Command timed out after 30000ms'), that is your shell's own 30-second limit, NOT a land failure: the land keeps running inside Kanban after your caller is gone. Run 'kanban task land --status' to see what actually happened before you retry or report anything.
   - If it reports an index.lock error, Kanban's own git polling is holding it: wait a few seconds and retry a few times. Never delete the lock file and never bypass hooks with --no-verify.
   - If the branch name is refused, choose another name and retry once.
3. Document the feature. This is part of the work, not an optional extra.
   - Find out whether this repository is a fork or a vendored copy of a public project (git remote -v, README, an upstream or customisation document, a patch series, .kanban/memory.md).
   - If the repository already records the customisations applied to it, update that record: add this feature in the same place and in the same style.
   - If there is no such record, create a separate, self-contained document for this feature (for example docs/<feature-slug>.md) stating what it does, why it exists, which upstream files it touches, how it is configured, and how to re-apply it on the next upstream sync (conflict hotspots, files that must not diverge from upstream).
   - Keep the feature's own notes in that document instead of burying them in an unrelated README section.
4. Version the feature when the repository versions its changes: follow its existing convention (SemVer in package.json or pyproject.toml, a CHANGELOG entry, a dated customisation revision). Never invent a new scheme, never rename an existing version, and record in the feature document which version first shipped it.
5. Commit the documentation and any version bump on the same feature branch by running 'kanban task land --branch <branch-name>' again, so nothing is left uncommitted.
6. Report, one short line each:
   - Branch: the feature branch name
   - Commit: the commit id 'kanban task land' printed as commitId, as a bare hash
   - Pushed: the final commit id on the feature branch
   - {{base_ref}}: untouched
   - Docs: the document you created or updated, or "none" when the repository already covered it
   - Version: the version this ships in, or "unchanged"
   - Follow-up: anything a human still has to do (review, pull request, upstream sync), or "none"
`,
	// Same gap as the commit prompt: nothing said the shell's 30-second cut-off is not a land failure.
	`You are in a task worktree on a detached HEAD. Land this task's work on a NEW feature branch instead of {{base_ref}}.

Why: {{base_ref}} is the user's integration branch. This change has to arrive as a reviewable feature branch, so {{base_ref}} and the user's checkout of it must stay untouched.

Hard rules:
- Do not commit or push to {{base_ref}} for this work.
- Never run git checkout, git switch, git reset, git stash or git clean in this worktree, and never check out {{base_ref}} here.
- Land with 'kanban task land --branch <branch-name>', run from this worktree. It commits the pending changes and pushes that commit to the new branch, and it leaves {{base_ref}} and the local checkout untouched.
- Never force-push and never rewrite history that is already pushed.

Steps:
1. Choose the branch name.
   - Follow the repository's own convention: look at the existing remote branches (git branch -r) and reuse its prefixes (feature/, feat/, fix/, kanban/...).
   - When nothing is visible, use feature/<short-kebab-slug>. The slug names the feature, not the task id.
2. Run 'kanban task land --branch <branch-name>' in this worktree.
   - If it reports an index.lock error, Kanban's own git polling is holding it: wait a few seconds and retry a few times. Never delete the lock file and never bypass hooks with --no-verify.
   - If the branch name is refused, choose another name and retry once.
3. Document the feature. This is part of the work, not an optional extra.
   - Find out whether this repository is a fork or a vendored copy of a public project (git remote -v, README, an upstream or customisation document, a patch series, .kanban/memory.md).
   - If the repository already records the customisations applied to it, update that record: add this feature in the same place and in the same style.
   - If there is no such record, create a separate, self-contained document for this feature (for example docs/<feature-slug>.md) stating what it does, why it exists, which upstream files it touches, how it is configured, and how to re-apply it on the next upstream sync (conflict hotspots, files that must not diverge from upstream).
   - Keep the feature's own notes in that document instead of burying them in an unrelated README section.
4. Version the feature when the repository versions its changes: follow its existing convention (SemVer in package.json or pyproject.toml, a CHANGELOG entry, a dated customisation revision). Never invent a new scheme, never rename an existing version, and record in the feature document which version first shipped it.
5. Commit the documentation and any version bump on the same feature branch by running 'kanban task land --branch <branch-name>' again, so nothing is left uncommitted.
6. Report, one short line each:
   - Branch: the feature branch name
   - Commit: the commit id 'kanban task land' printed as commitId, as a bare hash
   - Pushed: the final commit id on the feature branch
   - {{base_ref}}: untouched
   - Docs: the document you created or updated, or "none" when the repository already covered it
   - Version: the version this ships in, or "unchanged"
   - Follow-up: anything a human still has to do (review, pull request, upstream sync), or "none"
`,
];

export const LEGACY_DEFAULT_OPEN_PR_PROMPT_TEMPLATES: readonly string[] = [
	`You are in a worktree on a detached HEAD. When you are finished with the task, open a pull request against {{base_ref}}.

- Do not run destructive commands: git reset --hard, git clean -fdx, git worktree remove, rm/mv on repository paths.
- Do not modify the base worktree.
- Keep all PR preparation in the current task worktree.

Steps:
1. Ensure all intended changes are committed in the current task worktree.
2. If currently on detached HEAD, create a branch at the current commit in this worktree.
3. Push the branch to origin and set upstream.
4. Create a pull request with base {{base_ref}} and head as the pushed branch (use gh CLI if available).
5. If a pull request already exists for the same head and base, return that existing PR URL instead of creating a duplicate.
6. If PR creation is blocked, explain exactly why and provide the exact commands to complete it manually.
7. Report:
   - PR title: PR URL
   - Base branch
   - Head branch
   - Any follow-up needed`,
	`You are in a task worktree on a detached HEAD. Open a pull request for the task work against {{base_ref}}.

Hard rules:
- Never run git checkout, git switch, git reset, git stash, or git clean in this worktree, and never check out {{base_ref}} here. This directory is the live working copy of a running Kanban task.
- Do not modify any other worktree or the base branch checkout.
- Never force-push and never rewrite published history.

Steps:
1. Ensure all intended changes are committed in this worktree on the current detached HEAD. Record the commit hash C.
2. Create a branch ref at C without checking it out: git branch <branch-name> C (for example kanban/task-<short-sha>).
3. Push it: git push -u origin <branch-name>
4. Create a pull request with base {{base_ref}} and head <branch-name> (use the gh CLI when available).
5. If a pull request already exists for the same head and base, return that existing PR URL instead of creating a duplicate.
6. If PR creation is blocked, explain exactly why and provide the exact commands to complete it manually.
7. Report:
   - PR title: PR URL
   - Base branch
   - Head branch
   - Any follow-up needed`,
];

export const LEGACY_DEFAULT_DIVERGENCE_PROMPT_TEMPLATES: readonly string[] = [
	// Stated the conflict policy inline. It now comes from
	// `src/prompts/conflict-resolution-policy.ts` so the task-land prompt teaches the same rule.
	`Resolve a git rebase conflict for {{base_ref}} in a scratch worktree.

- Scratch worktree: {{worktree_path}} (detached HEAD, already mid-rebase)
- Branch being reconciled: {{base_ref}}
- Conflicted files: {{conflict_files}}

Rules:
- Work ONLY inside {{worktree_path}}. Never run git in any other directory: the user's checkout and every other worktree are off limits, even to inspect them.
- Never run git push, git checkout, git switch, git reset --hard, git stash, or git clean.
- Never edit a file outside {{worktree_path}}.

Steps:
1. Open each conflicted file and resolve the markers (<<<<<<<, =======, >>>>>>>), keeping both the incoming change and the local intent wherever that is possible.
2. After each file: git -C {{worktree_path}} add <path>
3. When every conflict is resolved: git -C {{worktree_path}} rebase --continue
   Repeat steps 1-3 if a later commit conflicts too.
4. Stop once \`git -C {{worktree_path}} status\` reports a clean tree with no rebase in progress.

Report:
- Each file you resolved, and how you resolved it
- The final \`git -C {{worktree_path}} rev-parse HEAD\`
- Anything you were unsure about`,
];

export const LEGACY_DEFAULT_PROMPT_TEMPLATES: readonly string[] = [
	...LEGACY_DEFAULT_COMMIT_PROMPT_TEMPLATES,
	...LEGACY_DEFAULT_FEATURE_PROMPT_TEMPLATES,
	...LEGACY_DEFAULT_OPEN_PR_PROMPT_TEMPLATES,
	...LEGACY_DEFAULT_DIVERGENCE_PROMPT_TEMPLATES,
];
