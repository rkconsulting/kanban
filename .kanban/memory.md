# Kanban project memory

## Working agreements
- **Plan first:** inspect code; give a concrete plan with exact files/lines/invariants; stop for explicit approval before writes. Short directives mean *implement*, not re-plan.
- **Report once, then wait.** Silence ≠ approval. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, or touch files.
- Expect design input beyond the literal ask: sketch what else belongs, converge; don't implement unasked extras. End plans with behaviour changes needing explicit yes/no + numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement.
- **Never commit/push without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked. Land from this worktree with `kanban task land`.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command. In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never run git in `/Users/rob/dev/projects/kanban`** (the user's checkout). Base-branch sync fast-forwards it, or the user runs `git -C … pull --ff-only` / top-bar `⇅`. We only report state and the command.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. If rejected non-fast-forward, land via a scratch checkout cherry-pick on top of current `origin/rkc-custom`, then remove the scratch worktree.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams.
- Don't touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- Ask before validation suites, except where an approved plan already authorised them. Pre-commit hook runs typecheck + `test:fast` (~1003 tests); a landed commit is validated by definition.
- Small-file rule: split rather than grow a file past ~hundreds of lines.

## Session state — read first
- **This activity batch is again byte-identical re-sends** of material already handled: Proposal A plan report (×4: land can't succeed twice + `⇅` memory-commit diagnosis, phases P0–P10, B1–B10, Q1–Q7) and Proposal B "Implementation complete" report (×2). Zero new information. Do not re-derive, re-report, verify, or edit for any of it.
- **Proposal A** ("still no edits"): no-op. Its plan has since been **implemented and landed** — see "Land / memory immunity". Do not re-plan it.
- **Proposal B** ("nothing is committed… say the word"): no-op; the "nothing is committed" line is **stale**. This worktree currently has **no uncommitted work**. Before re-implementing anything from it, check whether `web-ui/src/components/shared/base-ref-label.tsx` exists.
- **`origin/rkc-custom` tip is `e21186e59c4f34843b545ad36553fd74f8ef0b01`** (landed by direct fast-forward `fed246c0..e21186e5`). Nothing force-pushed.
- **History note:** the first landing of the lock/safety-net/`landTask` work was a cherry-pick — worktree commit `ec68f815`, pushed as `4a97678a` on top of `9ca24aff` after a non-fast-forward rejection. Re-sends of that older report are no-ops.
- **Last shipped, newest first:** `e21186e5` lock-compromise crash fix + `kanban task land` + memory squash → `fed246c0` reopen a task's Cline session instead of failing a restored send → `3d531b3f` Cline transcript-loading state → `6ab968aa` chat draft durability/transcript resilience/connection grace → `a182b079` "Preparing worktree…" card indicator.
- **Local `rkc-custom` in `/Users/rob/dev/projects/kanban` still needs user reconcile.** Clean but diverged from `origin/rkc-custom` (re-check counts, don't quote stale ones). Then root `npm run build` and restart `kanban` — server/runtime code only goes live after that.
- **Other outstanding:** `npm install` in that checkout (lockfiles changed; use `npm install`, **not** `npm ci`). Offered, unconfirmed: bump `js-yaml` override floor (was `>=4.3.1 <5`).
- Previous memory doc carried committed conflict markers; consolidation merged them. Don't go looking for other repo files to fix unasked (user: "separately when you want").

## Architecture notes (repo)
- Task worktrees are created `git worktree add --detach`, so `branch` is `null` in workspace snapshots; `card.baseRef` (and its copy in the workspace metadata stream) is already delivered to the browser.
- Key paths: `src/workspace/` (task-land, base-branch sync/reconcile, worktree lifecycle), `src/memory/`, `web-ui/src/components/` (board-card, top-bar, card-detail-view, git-status-pill), `web-ui/src/components/shared/`.
- Managed-file helpers follow a pattern: `managed-excludes.ts` writes a Kanban-owned block into `.git/info/*` (now joined by `managed-attributes.ts`).
- Base-branch sync: `src/workspace/base-branch-sync-git.ts` (`syncBaseBranchCheckout`, `reconcileBaseBranchDivergence`, `getSyncLock`); locking primitives in `src/fs/locked-file-system.ts` (`withLocks`, `proper-lockfile`).
- `.../.git/kanban-base-branch-sync.lock` is a **directory created by `proper-lockfile`** for Kanban's own sync — plain git never touches it. Its default `onCompromised` threw from a `setTimeout`; that was the crash cause (fixed in `e21186e5`).
- Warning plumbing: `reportRuntimeWarning`, sink set in `src/cli.ts` (~line 453, right after `setRuntimeWarningSink`); convention is **no `console.*` outside `cli.ts`**. Retired default prompt text goes to `src/config/legacy-default-prompt-templates.ts`.
- **No `SKILL.md` in this repo**; the worktree contract + `DEFAULT_COMMIT_PROMPT_TEMPLATE` in `runtime-config.ts` are the only injected guidance.
- `src/commands/task.ts` + `workspaceApi` mutations exist; publish-style precedent is `kanban workspace checkouts publish`. `resolveTaskScope` is exported from `src/workspace/workspace.ts` and reused by `kanban task land`.
- Cherry-pick landings resolve `TODO.md`/`IMPLEMENT.md` to the **remote's** canonical versions; durable records of a change belong in `AGENTS.md`, `STRUCTURE.md`, `docs/architecture.md`.

## Historical root causes (fixed — keep for orientation only)
1. **`land` could not succeed twice:** old `task-land.ts` pushed `HEAD:refs/heads/<base>` with no fetch/integration; a worktree detached at time *T* became a non-ancestor as soon as anything pushed to `origin/<base>` → deterministic rejection. `runtime-config.ts` told the agent to "run it once more" (impossible), and the contract forbade manual git. It also reported `gitStatus: "uncommitted"` for already-committed work.
2. **Memory commits caused `⇅` failures:** `project-memory-commit.ts` amended the previous memory commit while unpushed, so the checkout permanently carried exactly one unpushed `.kanban/memory.md` commit → any other branch push meant `ahead=1, behind=1` → diverged → `⇅` (`base-branch-divergence-control.tsx:30-33`). Rebasing conflicted on the same file every time ("reconcile-conflicted", left untouched).
3. **Circular dirty-memory block:** consolidation wrote then skipped committing on `git_operation_in_progress` / `memory_ignored_by_git`, leaving the file dirty/untracked, which blocked the fast-forward. `git stash push --include-untracked` does **not** cover ignored files, so the stash ladder couldn't help.
- Root framing: project memory was a conflicting writer on a shared branch by construction, and neither `⇅` nor `land` had memory-specific handling.

## Land / memory immunity (current behaviour)
- Task landing and base-branch moves are immune to project memory. `kanban task land` integrates `origin/<base>` into the task worktree itself (`task-land-integration.ts`: fetch, ancestor check, rebase, push; conflicts are left paused with `conflictFiles` and resumed by the next land; `--abort` unwinds; `landAutoRebase` off restores push-only behaviour).
- Only Kanban's own disposable worktree is ever rebased — the user's checkout is still reported, never rewritten.
- Memory immunity is four modules: `memory-path-scope.ts` (what counts as Kanban's own `.kanban/` changes), `project-memory-merge.ts` (model-backed 3-way merge, deterministic union only when no model is configured, compaction past the byte budget; prompt editable as `mergePrompt` in Settings → Memory), `memory-only-push.ts` (pushes memory-only commits, squashing into a memory-only origin tip under `--force-with-lease`, gated on every ahead commit being Kanban's) and `memory-safe-checkout.ts` (carries a pending memory file through a branch move instead of stashing it into a conflict).
- `.kanban/memory.md` gets `merge=union` via a managed `.git/info/attributes` block (`src/workspace/managed-attributes.ts`).
- Defaults now **on**: `autoRebaseMemoryOnlyDivergence`, `memorySquashOnOrigin`, `landAutoRebase`, `agentAssistedBranchReconcile`. (`landAgentResolve` remains opt-in.)
- A memory tick with no new history still commits a leftover dirty memory file, and an ignored-but-tracked memory file is force-added — both were ways memory could sit dirty and block a fast-forward.

## Detached-worktree base ref UI (Proposal B)
- Diagnosis: the base ref was never *rendered*, not missing. Board card fell back to `branch ?? headCommit.slice(0,8) ?? "HEAD"`; top bar to `branch ?? snapshot.headCommit.slice(0,8) ?? "initializing"`.
- `web-ui/src/components/shared/base-ref-label.tsx` — `BaseRefLabel`: plain selectable ref text, optional branch glyph / `on` prefix, nothing for empty ref; one shared explanation string.
- `board-card.tsx` (serves home board and detail sidebar): worktree line gains `⑂ <baseRef> @<head>`; cards with no worktree line (backlog, Done with unknown project path) get a compact muted `⑂ <baseRef>` row. Static strings only — cards stay O(1), no fetch.
- `top-bar.tsx`: `on <baseRef>` beside selected task ref; label also falls back to `taskWorkspaceInfo.headCommit` so open tasks no longer show "initializing".
- `card-detail-view.tsx`: `shrink-0` "Worktree base ref" band above the card list; `ColumnContextPanel` keeps owning scroll/height.
- Tests: `base-ref-label.test.tsx` (6) plus base-ref cases in `board-card`, `top-bar` (store-mocked metadata), `card-detail-view` (band present/absent, `shrink-0`).
- Docs touched: `STRUCTURE.md` (new "Worktree base ref" section + invariants), `AGENTS.md` (detached-worktree note), `TODO.md`, `IMPLEMENT.md`.
- No runtime/server code changed ⇒ no restart needed; UI appears in the dogfood app only after `npm run web:build` in the user's checkout (preview with `npm run web:dev` here against the live runtime).

## Gotchas
- Radix `ui/tooltip` **throws without a `TooltipProvider`** (broke 26 existing card tests). Prefer a native `title` for standalone labels, matching `git-status-pill.tsx` — also keeps text copy-friendly.
- `branch` is `null` for detached task worktrees: any UI fallback chain on `branch` silently degrades to a commit hash.
- Panel/layout: keep new bands `shrink-0` and leave scroll/height ownership with the existing container component.
- `git stash push --include-untracked` does not cover git-ignored files (relevant to `.kanban/memory.md`).
- `proper-lockfile`'s default `onCompromised` throws asynchronously — set an explicit handler that reports a warning instead.

## Validation commands
- `npm run typecheck`, `npm run lint`, `npm run test:fast` (repo root).
- `npm --prefix web-ui run typecheck`; web-ui vitest (last run: 689 tests / 97 files green); `biome check` on touched files.
