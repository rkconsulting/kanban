# Kanban project memory

## Working with the user
- **Plan first:** inspect code, present a concrete plan with exact files/lines/invariants, then stop for explicit approval before any write/edit. User says when to implement. Short directives mean implement, not re-plan.
- **Send a plan once, then wait.** Silence is not approval. If a batch only replays an already-delivered plan/report, do not re-derive, re-plan, re-report, or touch files — just keep memory current.
  - The lock-compromise plan (below) has been replayed **verbatim many times**, including a whole batch of six identical copies. Treat further identical replays as no-op: no files touched, no new analysis, no re-reporting. Only a genuine new answer/decision moves it forward.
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
- **Nothing uncommitted here.** Last shipped: **reopen a task's Cline session instead of failing a restored send** — approved, implemented, validated, committed, pushed as **`fed246c07052133f8e804816c5d9711bfc6516ec`** (direct FF `6ab968aa..fed246c0` on `origin/rkc-custom`). Message: `[FEAT] reopen a task's Cline session instead of failing a restored send`. Task worktree stayed detached at `95e7f542` with the commit on top; nothing force-pushed; no destructive commands.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` still needs user reconcile.** Clean but diverged (was ~5 ahead / 1 behind at push time — re-check, don't quote). `git merge --ff-only origin/rkc-custom` correctly refused, changed nothing. Fix is theirs: `git pull --rebase` (or top bar `⇅`), then root `npm run build`, then restart `kanban`. Server/runtime code, so only live after that.
- **Other outstanding:** `npm install` in that checkout (lockfiles changed; use `npm install`, **not** `npm ci` — merged lockfile came from the upstream branch tree). Offered, unconfirmed: bump `js-yaml` override floor (was `>=4.3.1 <5`).
- Earlier work shipped to `origin/rkc-custom`:
  1. Cline chat **transcript-loading state** → `3d531b3f` (14 files, +328/−37; pre-commit biome + `tsc` + 995 fast tests).
  2. **Chat draft durability + transcript resilience + connection grace** → worktree `95e7f542`, pushed as `6ab968aa` via cherry-pick from a scratch checkout (direct push rejected non-fast-forward; two conflicts resolved keeping both sides). Scratch worktree removed.
  3. **"Preparing worktree…" card indicator** → `a182b079` (FF `43dd700c..a182b079`, 12 files).
  4. **Reopen a task's session instead of failing a restored send** → `fed246c0`.

## Architecture notes (durable, discovered while diagnosing)
- Base-branch sync lives in `src/workspace/base-branch-sync-git.ts` (`syncBaseBranchCheckout`, `reconcileBaseBranchDivergence`, `getSyncLock`); locking primitives in `src/fs/locked-file-system.ts` (`withLocks`, `proper-lockfile`).
- The `.../.git/kanban-base-branch-sync.lock` path is a **directory created by `proper-lockfile`** for Kanban's own base-branch sync — plain git never touches it. Its default `onCompromised` throws from a `setTimeout`; **no `process.on("uncaughtException")` exists anywhere in the runtime** today.
- Warning plumbing: `reportRuntimeWarning` with the sink set in `src/cli.ts` (~line 453, right after `setRuntimeWarningSink`); convention is **no `console.*` outside `cli.ts`**.
- **"Commit + Push" is 100% prompt-driven:** `use-git-actions.ts` → `runTaskGitAction` only builds `buildTaskGitActionPrompt` and sends it to the agent; the agent then runs raw `git fetch`/`git push` (instructed by `task-worktree-contract.ts` ~lines 86–90). Kanban only fast-forwards the base checkout afterward via autosync. There is **no server-side deterministic landing**.
- **No `SKILL.md` in this repo** (the MCP-era skill generator referenced in `.plan/` is absent); the worktree contract + `DEFAULT_COMMIT_PROMPT_TEMPLATE` in `runtime-config.ts` are the only injected guidance. Retired prompt text goes to `src/config/legacy-default-prompt-templates.ts`.
- `src/commands/task.ts` + `workspaceApi` mutations exist; precedent for a publish-style command is `kanban workspace checkouts publish`.

## Pending plan — lock compromise crash + base-ref landing (awaiting answers, nothing implemented)
Diagnosed only; **no files changed, no approval.** Plan delivered many times — stay silent if a batch only replays it.

### Root cause (verified)
- `kanban` dies outright during a restore-from-Done (seen on project `casabot-manager`): `code: 'ECOMPROMISED'`, `syscall: 'stat'`, `path: <commondir>/kanban-base-branch-sync.lock`.
- Classic compromise: sync held the lock across a network `git fetch`; lock judged stale/lost (laptop sleep past the 10 s window, or two overlapping syncs stealing it) → default `onCompromised` throws → uncaught → Node exits.
- Separate real problem: every base-ref interaction is manual agent git, exactly the "conflicts can arise" concern.

### Workstream A — crash fix + self-healing (must-ship)
1. `src/fs/locked-file-system.ts`: non-throwing default `onCompromised` for every lock — warn `"[kanban] lock compromised on <path>: <reason>"` via `reportRuntimeWarning`, record it, **never throw / never reject**. In `withLocks` `finally`, wrap each `release()` in try/catch swallowing `ERELEASED`/errors so a compromised lock can't mask the result. Self-healing is sound: sync is idempotent — `merge --ff-only` refuses cleanly, stash ladder is re-entrant (apply-by-SHA, never `pop`), git's own `index.lock` serialises accidental concurrency.
2. `src/workspace/base-branch-sync-git.ts`: `getSyncLock` gets `staleMs: 30_000` (was implicit 10 s).
3. New `src/core/process-safety-net.ts`, installed early in `src/cli.ts` (~line 453): `uncaughtException` + `unhandledRejection` → log via `reportRuntimeWarning`, keep running; crash-loop guard (~5 identical errors in ~10 s) falls through to the existing `graceful-shutdown` path.
4. Tests: `test/runtime/locked-file-system.test.ts` (default `onCompromised` installed, non-throwing, warns, op still resolves; `ERELEASED` release swallowed; caller-supplied `onCompromised` wins; `staleMs: 30_000`) + new `process-safety-net` unit test (stays alive; trips graceful path on loop).

### Workstream B — `kanban task land` (agent tooling; optional now)
- New `workspaceApi` mutation + `src/commands/task.ts` subcommand (analogue of `workspace checkouts publish`). Run from the agent worktree, entirely under the base-branch-sync lock: resolve worktree/base ref → `git add -A` + commit with hooks (skip if nothing) → `git push origin HEAD:refs/heads/<base>` → `syncBaseBranchCheckout` (self-healing) → emit structured JSON including the `GIT_STATUS:` the agent should report.
- Messaging: rewrite the raw-git block in `task-worktree-contract.ts` to "always prefer `kanban task land`" with the *why* (base ref lives in the user's checkout; only Kanban may move it — it serialises with a lock and recovers safely; manual git causes conflicts/data loss). Retarget `DEFAULT_COMMIT_PROMPT_TEMPLATE` in `runtime-config.ts`, declare its variables next to the builder, move retired raw-git text into `src/config/legacy-default-prompt-templates.ts`.

### Open decisions (user must answer)
- Option 1 (recommended): ship A + "never mutate a base checkout by hand" prompt wording now; file `kanban task land` as a follow-up. Option 2: A + B together.
- Behaviour yes/no: (1) stray async throws log and keep running instead of exiting; (2) sync lock stale window 10 s → 30 s.
- Crash-loop threshold acceptable at ~5 identical errors / ~10 s?
- Command naming if B now: `task land` / `task publish` (mirrors `checkouts publish`) / `task commit`.
