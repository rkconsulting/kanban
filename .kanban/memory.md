# Kanban project memory

## Working with the user
- **Plan first:** inspect code, present a concrete plan with exact files/lines/invariants, then stop for explicit approval before any write/edit. The user says when to implement. Short directives mean implement, not re-plan.
- **Send a plan once, then wait.** Silence is not approval. Batches that verbatim-repeat an already-delivered plan/report/completion summary are no-ops: do not re-derive, re-plan, re-report, or touch files — just keep memory current. Only a genuine new answer/decision moves work forward.
- Expect design input beyond the literal ask: sketch what else belongs, converge, but do not implement extras unasked.
- End plans with behaviour changes needing explicit yes/no, plus numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement.
- **Never commit or push without explicit go-ahead.** Ask; leave the branch untouched if the user wants visual verification first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report exact state and the fix command. In this task worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes.
- When a fix appears to do nothing, verify the running process and asset path before theorising; the user expects evidence from real seams.
- Do not touch the dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in "what's missing from the branch" sweeps.
- Ask before validation suites (biome/typecheck/tests), except where the user's plan answers already authorised them.

## Session state — read first
- **This task worktree is a detached HEAD from `rkc-custom`.** Both workstreams below are implemented + validated, **nothing committed**. The completion summary has been delivered and then repeated verbatim many times (latest batches contained *only* such repeats — no new answer/decision, so they are no-ops; do not re-summarise, re-plan, or re-open the questions).
- **Workstream 1 — lock-compromise crash fix + `kanban task land`** (see Implemented). Docs updated. Validation clean: `npx tsc --noEmit`, `npm run test:fast` (1003 passed, 102 files), biome on changed files.
- **Workstream 2 — project-memory `[UPD]` message + consecutive-memory-commit squash.** Docs updated (`AGENTS.md`, `STRUCTURE.md`, `docs/architecture.md`, `TODO.md`, `IMPLEMENT.md`). Validation: `tsc -p tsconfig.json --noEmit` exit 0, `vitest run test/runtime/memory/project-memory-commit.test.ts` 10/10, biome clean on the two TS files. Full `test:fast` not re-run for this workstream.
- Intended landing when approved: commit and push to `HEAD:refs/heads/rkc-custom`, then clear `IMPLEMENT.md`.
- **Awaiting user answers (same three, still unanswered — ask once, don't repeat):** (a) confirm landing branch/target, (b) whether to resolve the pre-existing merge-conflict markers (below), (c) whether to clear `IMPLEMENT.md` on commit.
- **Last shipped:** reopen a task's Cline session instead of failing a restored send — `fed246c07052133f8e804816c5d9711bfc6516ec` (direct FF `6ab968aa..fed246c0` on `origin/rkc-custom`). Nothing force-pushed.
- Earlier shipped to `origin/rkc-custom`: Cline transcript-loading state `3d531b3f`; chat draft durability/transcript resilience/connection grace `6ab968aa` (cherry-picked from a scratch checkout after a non-fast-forward reject, two conflicts resolved keeping both sides; scratch worktree removed); "Preparing worktree…" card indicator `a182b079`.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` still needs user reconcile.** Clean but diverged (don't quote counts — re-check). `git merge --ff-only origin/rkc-custom` correctly refused, changed nothing. Fix is theirs: `git pull --rebase` (or top bar `⇅`), then root `npm run build`, then restart `kanban`. Server/runtime code, so only live after that.
- **Other outstanding:** `npm install` in that checkout (lockfiles changed; use `npm install`, **not** `npm ci`). Offered, unconfirmed: bump `js-yaml` override floor (was `>=4.3.1 <5`).

## Known repo gotcha — committed conflict markers
- `AGENTS.md` (~112-117), `STRUCTURE.md` (~867-893), `TODO.md` (~52-102) contain **literal unresolved merge-conflict markers** (`<<<<<<< HEAD` / `=======` / `>>>>>>> 95e7f542`) already present **at HEAD**, left by the earlier cherry-pick. Not introduced by current edits (different regions), and committing will not remove them. Line numbers approximate.
- Especially worth fixing in `AGENTS.md` since agents read it. Offered separately or folded in — unanswered; do not touch unasked.

## Architecture notes (durable)
- Base-branch sync lives in `src/workspace/base-branch-sync-git.ts` (`syncBaseBranchCheckout`, `reconcileBaseBranchDivergence`, `getSyncLock`); locking primitives in `src/fs/locked-file-system.ts` (`withLocks`, `proper-lockfile`).
- The `.../.git/kanban-base-branch-sync.lock` path is a **directory created by `proper-lockfile`** for Kanban's own base-branch sync — plain git never touches it. Its default `onCompromised` throws from a `setTimeout`; that was the crash cause.
- Warning plumbing: `reportRuntimeWarning`, sink set in `src/cli.ts` (~line 453, right after `setRuntimeWarningSink`); convention is **no `console.*` outside `cli.ts`**. Retired default prompt text goes to `src/config/legacy-default-prompt-templates.ts`.
- **"Commit + Push" used to be 100% prompt-driven:** `use-git-actions.ts` → `runTaskGitAction` only builds `buildTaskGitActionPrompt`; the agent then ran raw `git fetch`/`git push` (per `task-worktree-contract.ts` ~86-90). No server-side deterministic landing existed. Now agents are told to use `kanban task land`.
- **No `SKILL.md` in this repo**; the worktree contract + `DEFAULT_COMMIT_PROMPT_TEMPLATE` in `runtime-config.ts` are the only injected guidance.
- `src/commands/task.ts` + `workspaceApi` mutations exist; precedent for a publish-style command is `kanban workspace checkouts publish`. `resolveTaskScope` is exported from `src/workspace/workspace.ts` and reused by `kanban task land`.
- **Project memory commits** (`src/memory/`):
  - Scheduler: `startMemoryConsolidationScheduler` started at `src/server/runtime-server.ts:150` with **no `intervalMs` override** → `DEFAULT_INTERVAL_MS` = 5 min (`project-memory-scheduler.ts:27,85`, `unref`'d setInterval). Each tick calls `consolidateProjectMemory` (`project-memory-scheduler.ts:71`) per managed workspace with a path. No config knob for cadence; `intervalMs` is test-injectable only.
  - A commit happens only when: consolidation enabled, new archived turn history past the per-task watermark (`readArchiveEntriesSince`), non-empty LLM output, and the rewritten `memory.md` actually differs (`no_memory_changes` — `project-memory-commit.ts:92-95`). Net: ≤1 commit/project/5 min, none when idle.
  - Dialog "Consolidate now"/"Compact now" also commit (`src/trpc/memory-api.ts:151-158`).

## Implemented (this worktree) — lock compromise crash + `kanban task land`
Root cause: sync held the base-branch-sync lock across a network `git fetch`; staleness (laptop sleep past the window, or racing syncs) tripped `proper-lockfile`'s default `onCompromised`, which threw from a background timer → uncaught → process exit.

- **A1. `src/fs/locked-file-system.ts`** — always installs a **non-throwing `onCompromised`** (warns via `reportRuntimeWarning`, never rejects → next idempotent sync self-heals); release loop swallows `ERELEASED`. Safe because `merge --ff-only` refuses cleanly, the stash ladder is re-entrant (apply-by-SHA, never `pop`), and git's own `index.lock` serialises accidental concurrency.
- **A2. `src/workspace/base-branch-sync-git.ts`** — `getSyncLock` uses `BASE_BRANCH_SYNC_LOCK_STALE_MS` = **30 s** (was implicit 10 s).
- **A3. `src/core/process-safety-net.ts`** (new), installed early in `src/cli.ts` — logs stray `uncaughtException`/`unhandledRejection` and keeps the process alive; escalates to graceful shutdown only on a crash loop (~5 identical errors in 10 s).
- **B. `src/workspace/task-land.ts`** (new) — commit worktree → `git push origin HEAD:refs/heads/<base>` → fast-forward the checkout (never rebases); one-shot retry on busy `index.lock`; skips when nothing to commit. Wired through `workspace.landTask` (api-contract schemas, api-validation parser, workspace-api handler, app-router procedure) and `kanban task land` (`src/commands/task.ts`, resolves the task from the worktree cwd).
- **Messaging:** `task-worktree-contract.ts` and `DEFAULT_COMMIT_PROMPT_TEMPLATE` now say "always prefer `kanban task land`; never hand-run git against a base checkout", with the *why* (base ref lives in the user's checkout; only Kanban may move it — it serialises under a lock and recovers safely; manual git causes conflicts/data loss).
- Tests: new `test/runtime/process-safety-net.test.ts`, `test/runtime/workspace/task-land.test.ts` (real git: commit→push→ff, nothing-to-do, no-worktree, rejected push); updated `locked-file-system.test.ts`, `task-worktree-contract.test.ts`.
- Gotchas: nothing-to-do relies on git printing "Everything up-to-date" **on stderr** — detect via `runOutput.output`. `landTask` resolves the base branch from the workspace's current branch (same as existing sync); a card `baseRef` diverging from the current branch would push to the current branch — acceptable/consistent with autosync today, tighten later by reading the card's `baseRef`.

## Implemented (this worktree) — memory `[UPD]` message + squash consecutive memory commits
Answers that shaped it: message = `[UPD] update project memory`; keep the pushed-history guard; leave the 5-min cadence as-is; keep the result shape unchanged (no `amended` flag).

- `src/memory/project-memory-commit.ts:30` — `PROJECT_MEMORY_COMMIT_MESSAGE = "[UPD] update project memory"` (referenced only in that file).
- Amend-vs-new decision in the memory commit path, after the existing `diff --cached` change detection:
  - `isHeadProjectMemoryCommit` — `git show --name-only --pretty=format: HEAD` changeset is **exactly** `{ .kanban/memory.md }` (message-agnostic; can never fold into real work).
  - `isHeadCommitPushed` — `git rev-parse --abbrev-ref --symbolic-full-name @{upstream}`; no upstream ⇒ unpushed; else `git merge-base --is-ancestor HEAD @{upstream}` exit 0 ⇒ pushed ⇒ **not safe**, normal new commit (guards published history).
  - `hasCommitParent` — no amend for a root commit.
  - Safe ⇒ partial **`git commit --amend --no-verify -m MSG -- .kanban/memory.md`** (only `memory.md` folds in; other staged work stays staged). Otherwise the existing path-limited `git commit`.
  - The one-shot `index.lock` retry is shared by both paths.
- Net effect: at most one memory commit between real work commits; published memory commits never rewritten. `ProjectMemoryCommitResult` / `runtimeProjectMemoryJobResponseSchema` shape unchanged (no tRPC/toast ripple).
- Verified partial-amend semantics against real git before coding (commit count unchanged, only `memory.md` folds in, other staged work survives).
- Tests: `test/runtime/memory/project-memory-commit.test.ts` now 10 (5 new real-git cases: `[UPD]` message, amend-in-place, staged-work survives amend, work-commit boundary forces a new commit, pushed commit not amended).
- Docs (current-state only): `AGENTS.md` (~105), `STRUCTURE.md` (~395-398), `docs/architecture.md` (~421), `TODO.md`, `IMPLEMENT.md`.
