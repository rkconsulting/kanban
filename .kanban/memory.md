# Kanban project memory

## Working with the user
- **Plan first:** inspect code, present a concrete plan with exact files/lines/invariants, then stop for explicit approval before any write/edit. The user says when to implement. Short directives mean implement, not re-plan.
- **Send a report once, then wait.** Silence is not approval. Batches that verbatim-repeat an already-delivered plan/report/completion summary are no-ops: do not re-derive, re-plan, re-report, or touch files — just keep memory current. Only a genuine new answer/decision moves work forward.
- Expect design input beyond the literal ask: sketch what else belongs, converge, but do not implement extras unasked.
- End plans with behaviour changes needing explicit yes/no, plus numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement.
- **Never commit or push without explicit go-ahead.** Ask; leave the branch untouched if the user wants visual verification first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report exact state and the fix command. In this task worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never run git in `/Users/rob/dev/projects/kanban`** — that checkout is the user's. Kanban's base-branch sync fast-forwards it, or the user runs `git -C … pull --ff-only` / top-bar `⇅` (`workspace.reconcileBaseBranch`). We only report state and the command.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes. If the push is rejected non-fast-forward, land via a scratch checkout cherry-pick on top of current `origin/rkc-custom`, then remove the scratch worktree.
- When a fix appears to do nothing, verify the running process and asset path before theorising; the user expects evidence from real seams.
- Do not touch the dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in "what's missing from the branch" sweeps.
- Ask before validation suites (biome/typecheck/tests), except where the user's plan answers already authorised them.
- Pre-commit hook runs typecheck + `test:fast` on every commit (~1003 tests at last count), so a landed commit is validated by definition.

## Session state — read first
- **`origin/rkc-custom` tip is `e21186e59c4f34843b545ad36553fd74f8ef0b01`** (landed by direct fast-forward `fed246c0..e21186e5`). This worktree has **no uncommitted work**. Nothing force-pushed.
- **History note:** the first landing of the lock/safety-net/`landTask` work was a cherry-pick — worktree commit `ec68f815`, pushed as `4a97678a` on top of `9ca24aff` after a non-fast-forward rejection. That report predates later commits and has been repeated verbatim many times; those batches are **no-ops** — do not re-report or re-land.
- **Last shipped, newest first on `origin/rkc-custom`:** `e21186e5` lock-compromise crash fix + `kanban task land` + memory `[UPD]` squash → `fed246c0` reopen a task's Cline session instead of failing a restored send → `3d531b3f` Cline transcript-loading state → `6ab968aa` chat draft durability/transcript resilience/connection grace → `a182b079` "Preparing worktree…" card indicator.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` still needs user reconcile.** Clean but diverged from `origin/rkc-custom` (re-check counts, don't quote stale ones). `git merge --ff-only` correctly refused and changed nothing. Fix is theirs: `git pull --rebase` (or `⇅`), then root `npm run build`, then restart `kanban` — server/runtime code, so only live after that.
- **Other outstanding:** `npm install` in that checkout (lockfiles changed; use `npm install`, **not** `npm ci`). Offered, unconfirmed: bump `js-yaml` override floor (was `>=4.3.1 <5`).
- Open ask to the user, not yet taken up: resolve the committed conflict markers (below) — user said "separately when you want". Don't touch unasked.

## Known repo gotcha — committed conflict markers
- `AGENTS.md` (~112-117), `STRUCTURE.md` (~867-893), `TODO.md` (~52-102) contain **literal unresolved merge-conflict markers** (`<<<<<<< HEAD` / `=======` / `>>>>>>> 95e7f542`) present **at HEAD**, left by an earlier cherry-pick. Not introduced by recent edits (different regions); committing neither adds nor removes them.
- Especially worth fixing in `AGENTS.md` since agents read it. Fix separately or folded in — do not touch unasked.

## Architecture notes (durable)
- Base-branch sync lives in `src/workspace/base-branch-sync-git.ts` (`syncBaseBranchCheckout`, `reconcileBaseBranchDivergence`, `getSyncLock`); locking primitives in `src/fs/locked-file-system.ts` (`withLocks`, `proper-lockfile`).
- The `.../.git/kanban-base-branch-sync.lock` path is a **directory created by `proper-lockfile`** for Kanban's own base-branch sync — plain git never touches it. Its default `onCompromised` throws from a `setTimeout`; that was the crash cause.
- Warning plumbing: `reportRuntimeWarning`, sink set in `src/cli.ts` (~line 453, right after `setRuntimeWarningSink`); convention is **no `console.*` outside `cli.ts`**. Retired default prompt text goes to `src/config/legacy-default-prompt-templates.ts`.
- **"Commit + Push" used to be 100% prompt-driven:** `use-git-actions.ts` → `runTaskGitAction` only built `buildTaskGitActionPrompt`; the agent then ran raw `git fetch`/`git push` (per `task-worktree-contract.ts` ~86-90). No server-side deterministic landing existed. Now agents are told to use `kanban task land`.
- **No `SKILL.md` in this repo**; the worktree contract + `DEFAULT_COMMIT_PROMPT_TEMPLATE` in `runtime-config.ts` are the only injected guidance.
- `src/commands/task.ts` + `workspaceApi` mutations exist; precedent for a publish-style command is `kanban workspace checkouts publish`. `resolveTaskScope` is exported from `src/workspace/workspace.ts` and reused by `kanban task land`.
- Cherry-pick landings resolve `TODO.md`/`IMPLEMENT.md` to the **remote's** canonical versions; durable records of a change belong in `AGENTS.md`, `STRUCTURE.md`, `docs/architecture.md`.

## Project memory commits (durable)
- Scheduler: `startMemoryConsolidationScheduler` started at `src/server/runtime-server.ts:150` with **no `intervalMs` override** → `DEFAULT_INTERVAL_MS` = 5 min (`project-memory-scheduler.ts:27,85`, `unref`'d setInterval). Each tick calls `consolidateProjectMemory` (`project-memory-scheduler.ts:71`) per managed workspace with a path. No config knob for cadence; `intervalMs` is test-injectable only.
- A commit happens only when: consolidation enabled, new archived turn history past the per-task watermark (`readArchiveEntriesSince`), non-empty LLM output, and the rewritten `memory.md` actually differs (`no_memory_changes` — `project-memory-commit.ts:92-95`). Net: ≤1 commit/project/5 min, none when idle.
- Dialog "Consolidate now"/"Compact now" also commit (`src/trpc/memory-api.ts:151-158`).
- Message: `PROJECT_MEMORY_COMMIT_MESSAGE = "[UPD] update project memory"` (`src/memory/project-memory-commit.ts:30`, referenced only there).
- Amend-vs-new after change detection: `isHeadProjectMemoryCommit` (HEAD's changeset is **exactly** `{ .kanban/memory.md }`, message-agnostic), `isHeadCommitPushed` (`merge-base --is-ancestor HEAD @{upstream}`; no upstream ⇒ unpushed ⇒ not published), `hasCommitParent` (no amend for a root commit). Safe ⇒ partial **`git commit --amend --no-verify -m MSG -- .kanban/memory.md`** (only `memory.md` folds in; other staged work stays staged); otherwise the existing path-limited commit. Shared one-shot `index.lock` retry covers both paths.
- Net: at most one memory commit between real work commits; published memory history never rewritten. `ProjectMemoryCommitResult` / `runtimeProjectMemoryJobResponseSchema` shape unchanged (no tRPC/toast ripple).
- Partial-amend semantics verified against real git before coding: commit count unchanged, only `memory.md` folds in, other staged work survives.

## Shipped: `landTask` / process safety net
- **`src/workspace/task-land.ts`** — commit worktree → `git push origin HEAD:refs/heads/<base>` → fast-forward the checkout (never rebases); one-shot retry on busy `index.lock`; skips when nothing to commit. Wired through `workspace.landTask` (api-contract schemas, api-validation parser, workspace-api handler, app-router procedure) and `kanban task land` (`src/commands/task.ts`, resolves the task from the worktree cwd).
- **`src/core/process-safety-net.ts`** (installed early in `src/cli.ts`) — logs stray `uncaughtException`/`unhandledRejection`, keeps the process alive; graceful shutdown only on a crash loop (~5 identical errors in 10 s).
- `locked-file-system.ts` always installs a **non-throwing `onCompromised`** (warns via `reportRuntimeWarning`; next idempotent sync self-heals); release loop swallows `ERELEASED`. Safe because `merge --ff-only` refuses cleanly, the stash ladder is re-entrant (apply-by-SHA, never `pop`), and git's `index.lock` serialises accidental concurrency. `getSyncLock` uses `BASE_BRANCH_SYNC_LOCK_STALE_MS` = **30 s** (was implicit 10 s).
- Gotchas: nothing-to-do relies on git printing "Everything up-to-date" **on stderr** — detect via `runOutput.output`. `landTask` resolves the base branch from the workspace's current branch (same as existing sync); a card `baseRef` diverging from the current branch would push to the current branch — acceptable/consistent with autosync today, tighten later by reading the card's `baseRef`.
- Tests: `test/runtime/process-safety-net.test.ts`, `test/runtime/workspace/task-land.test.ts` (real git: commit→push→ff, nothing-to-do, no-worktree, rejected push), `test/runtime/memory/project-memory-commit.test.ts` (10 tests, 5 real-git amend cases), plus updated `locked-file-system.test.ts`, `task-worktree-contract.test.ts`.
- Docs already reflect current state: `AGENTS.md` (~105), `STRUCTURE.md` (~395-398), `docs/architecture.md` (~421), `TODO.md`, `IMPLEMENT.md`.
