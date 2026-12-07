# Kanban project memory

## Working with the user
- **Plan first:** inspect code, present a concrete plan with exact files/lines/invariants, then stop for explicit approval before any write/edit. User says when to implement. Short directives mean implement, not re-plan.
- **Send a plan once, then wait.** Silence is not approval. If a batch only replays an already-delivered plan/report (this happens a lot — verbatim repeats, sometimes whole batches), do not re-derive, re-plan, re-report, or touch files — just keep memory current. Only a genuine new answer/decision moves a plan forward.
- Expect design input beyond the literal ask: sketch what else belongs, converge, but do not implement extras unasked.
- End plans with behaviour changes needing explicit yes/no, plus numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement.
- **Never commit or push without explicit go-ahead.** Ask; leave branch untouched if the user wants visual verification first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report exact state and fix command. In this task worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes.
- When a fix appears to do nothing, verify the running process and asset path before theorising; user expects evidence from real seams.
- Do not touch dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in "what's missing from the branch" sweeps; upstream contributors' commits are not ours.
- Ask before validation suites (biome/typecheck/tests), except where the user's plan answers already authorised them.

## Session state — read first
- **Uncommitted work in this task worktree (awaiting commit go-ahead):** the lock-compromise crash fix + `kanban task land` (Workstreams A and B below) — implemented, docs updated (`AGENTS.md`, `STRUCTURE.md`, `docs/architecture.md`, `TODO.md`, `IMPLEMENT.md`), **not committed**.
  - Validation already run and clean: `npx tsc --noEmit`, `npm run test:fast` (1003 passed, 102 files), `biome check` on changed files.
  - Intended landing when approved: commit and push to `HEAD:refs/heads/rkc-custom`, then clear `IMPLEMENT.md`.
- **Last shipped:** reopen a task's Cline session instead of failing a restored send — `fed246c07052133f8e804816c5d9711bfc6516ec` (direct FF `6ab968aa..fed246c0` on `origin/rkc-custom`). Worktree was detached at `95e7f542` with the commit on top; nothing force-pushed.
- Earlier shipped to `origin/rkc-custom`: Cline transcript-loading state `3d531b3f`; chat draft durability/transcript resilience/connection grace `6ab968aa` (cherry-picked from scratch checkout after a non-fast-forward reject, two conflicts resolved keeping both sides; scratch worktree removed); "Preparing worktree…" card indicator `a182b079`.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` still needs user reconcile.** Clean but diverged (was ~5 ahead / 1 behind at push time — re-check, don't quote). `git merge --ff-only origin/rkc-custom` correctly refused, changed nothing. Fix is theirs: `git pull --rebase` (or top bar `⇅`), then root `npm run build`, then restart `kanban`. Server/runtime code, so only live after that.
- **Other outstanding:** `npm install` in that checkout (lockfiles changed; use `npm install`, **not** `npm ci` — merged lockfile came from the upstream branch tree). Offered, unconfirmed: bump `js-yaml` override floor (was `>=4.3.1 <5`).
- **Open plan awaiting answers:** project-memory `[UPD]` message + squash consecutive memory commits (last section). Replayed verbatim in bulk again recently — still **no files changed, no approval**. Treat repeats as no-ops.

## Architecture notes (durable)
- Base-branch sync lives in `src/workspace/base-branch-sync-git.ts` (`syncBaseBranchCheckout`, `reconcileBaseBranchDivergence`, `getSyncLock`); locking primitives in `src/fs/locked-file-system.ts` (`withLocks`, `proper-lockfile`).
- The `.../.git/kanban-base-branch-sync.lock` path is a **directory created by `proper-lockfile`** for Kanban's own base-branch sync — plain git never touches it. Its default `onCompromised` throws from a `setTimeout`; that was the crash cause.
- Warning plumbing: `reportRuntimeWarning`, sink set in `src/cli.ts` (~line 453, right after `setRuntimeWarningSink`); convention is **no `console.*` outside `cli.ts`**. Retired default prompt text goes to `src/config/legacy-default-prompt-templates.ts`.
- **"Commit + Push" used to be 100% prompt-driven:** `use-git-actions.ts` → `runTaskGitAction` only builds `buildTaskGitActionPrompt` and sends it to the agent, which then ran raw `git fetch`/`git push` (instructed by `task-worktree-contract.ts` ~lines 86–90). No server-side deterministic landing existed. Now agents are told to use `kanban task land`.
- **No `SKILL.md` in this repo** (the MCP-era skill generator referenced in `.plan/` is absent); the worktree contract + `DEFAULT_COMMIT_PROMPT_TEMPLATE` in `runtime-config.ts` are the only injected guidance.
- `src/commands/task.ts` + `workspaceApi` mutations exist; precedent for a publish-style command is `kanban workspace checkouts publish`. `resolveTaskScope` is exported from `src/workspace/workspace.ts` and reused by `kanban task land`.
- **Project memory commits** (`src/memory/`):
  - Scheduler: `startMemoryConsolidationScheduler` started at `src/server/runtime-server.ts:150` with **no `intervalMs` override** → `DEFAULT_INTERVAL_MS` = 5 min (`project-memory-scheduler.ts:27,85`, `unref`'d setInterval). Each tick calls `consolidateProjectMemory` (`project-memory-scheduler.ts:71`) per managed workspace with a path. No config knob for cadence; `intervalMs` is test-injectable only.
  - A commit happens only when: consolidation enabled, new archived turn history past the per-task watermark (`readArchiveEntriesSince`), non-empty LLM output, and the rewritten `memory.md` actually differs (`no_memory_changes` otherwise — `project-memory-commit.ts:92-95`). Net: ≤1 commit/project/5 min, ~12/hour during active sessions, none when idle.
  - Dialog "Consolidate now"/"Compact now" also commit (`src/trpc/memory-api.ts:151-158`). Message constant `PROJECT_MEMORY_COMMIT_MESSAGE` at `src/memory/project-memory-commit.ts:25`, referenced only in that file.

## Implemented (this worktree) — lock compromise crash + `kanban task land`
Root cause: sync held the base-branch-sync lock across a network `git fetch`; staleness (laptop sleep past the 10 s window, or racing syncs) tripped `proper-lockfile`'s default `onCompromised`, which threw from a background timer → uncaught → process exit.

- **A1. `src/fs/locked-file-system.ts`** — always installs a **non-throwing `onCompromised`** (warns via `reportRuntimeWarning`, never rejects → next idempotent sync self-heals); release loop swallows `ERELEASED`. Safe because `merge --ff-only` refuses cleanly, the stash ladder is re-entrant (apply-by-SHA, never `pop`), and git's own `index.lock` serialises accidental concurrency.
- **A2. `src/workspace/base-branch-sync-git.ts`** — `getSyncLock` uses `BASE_BRANCH_SYNC_LOCK_STALE_MS` = **30 s** (was implicit 10 s).
- **A3. `src/core/process-safety-net.ts`** (new), installed early in `src/cli.ts` — logs stray `uncaughtException`/`unhandledRejection` and keeps the process alive; escalates to the existing graceful-shutdown path only on a crash loop (~5 identical errors in 10 s).
- **B. `src/workspace/task-land.ts`** (new) — commit worktree → `git push origin HEAD:refs/heads/<base>` → fast-forward the checkout (never rebases); one-shot retry on a busy `index.lock`; skips when nothing to commit. Wired through `workspace.landTask` (`api-contract` schemas, `api-validation` parser, `workspace-api` handler, `app-router` procedure) and `kanban task land` (`src/commands/task.ts`, resolves the task from the worktree cwd).
- **Messaging:** `task-worktree-contract.ts` and `DEFAULT_COMMIT_PROMPT_TEMPLATE` now say "always prefer `kanban task land`; never hand-run git against a base checkout" with the *why* (base ref lives in the user's checkout; only Kanban may move it — it serialises under a lock and recovers safely; manual git causes conflicts/data loss).
- Tests: new `test/runtime/process-safety-net.test.ts`, `test/runtime/workspace/task-land.test.ts` (real git: commit→push→ff, nothing-to-do, no-worktree, rejected push); updated `locked-file-system.test.ts`, `task-worktree-contract.test.ts`.
- Gotchas: the nothing-to-do path relies on git printing "Everything up-to-date" **on stderr** — detect via `runOutput.output`. `landTask` resolves the base branch from the workspace's current branch (same as the existing sync); if a card's `baseRef` diverges from the current branch it would push to the current branch — acceptable/consistent with autosync today, tighten later by reading the card's `baseRef`.

## Pending plan — project-memory commit message `[UPD]` + squash consecutive memory commits (awaiting answers)
Delivered and replayed verbatim many times; **no files changed, no approval.** Further identical replays are a no-op.

- **Ask:** memory consolidation writes ~10 commits/hour during active sessions, muddling history.
- **Fix (proposed):** change `PROJECT_MEMORY_COMMIT_MESSAGE` in `src/memory/project-memory-commit.ts` to `[UPD] …`; in `commitMemoryFile`, after the existing `diff --cached` change-detection, **amend instead of commit** when safe:
  - HEAD is a memory commit → `git show --name-only --pretty=format: HEAD` changeset is exactly `{ .kanban/memory.md }` (message-agnostic; can't fold into real work).
  - HEAD is not already pushed → resolve `@{upstream}`; no upstream ⇒ safe; else `git merge-base --is-ancestor HEAD @{upstream}` exit 0 ⇒ **not safe** ⇒ normal new commit (guard against rewriting published history).
  - Don't amend when `HEAD~1` is missing (root commit).
  - Amend is partial/path-limited: `git commit --amend --no-verify -m MSG -- .kanban/memory.md`, other staged work untouched; share the existing `index.lock` one-shot retry between commit and amend paths.
  - Keep `ProjectMemoryCommitResult` / `runtimeProjectMemoryJobResponseSchema` shape unchanged.
- Files: `src/memory/project-memory-commit.ts`, `test/runtime/memory/project-memory-commit.test.ts` (real-git cases: `[UPD]` message; second pass amends; real work commit forces a new one; pushed memory commit not amended; unrelated staged work preserved), plus current-state docs bullets in `AGENTS.md` (~line 105), `STRUCTURE.md` (~395-398), `docs/architecture.md` (~421), `TODO.md`.
- **Open forks:** (1) exact wording — `[UPD] update project memory` vs `[UPD] project memory`; (2) keep the pushed-history guard (recommended) or amend unconditionally; (3) leave the 5-min cadence as-is or make it configurable / file a follow-up; (4) keep result shape unchanged (recommended) or add optional `amended` flag for the toast.
