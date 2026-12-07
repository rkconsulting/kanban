# Kanban project memory

## Working with the user
- **Plan first:** inspect code, present a concrete plan with exact files/lines/invariants, then stop for explicit approval before any write/edit. User says when to implement. Short directives mean implement, not re-plan.
- **Send a plan once, then wait.** Silence is not approval. If a batch only replays an already-delivered plan/report, do not re-derive, re-plan, re-report, or touch files — just keep memory current.
- Expect design input beyond the literal ask: sketch what else belongs, converge, but do not implement extras unasked.
- End plans with behaviour changes needing explicit yes/no, plus numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement.
- **Never commit or push without explicit go-ahead.** Ask; leave branch untouched if the user wants visual verification first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report exact state and fix command. In this task worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes.
- When a fix appears to do nothing, verify the running process and asset path before theorising; user expects evidence from real seams.
- Do not touch dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in “what’s missing from the branch” sweeps; upstream contributors’ commits are not ours.
- Ask before validation suites (biome/typecheck/tests), except where the user's plan answers already authorised them.

## Session state — read first
- **Nothing uncommitted here.** “Reopen a task's Cline session instead of failing a restored send” was approved, implemented, validated, committed, pushed as **`fed246c07052133f8e804816c5d9711bfc6516ec`** — direct fast-forward `6ab968aa..fed246c0` on `origin/rkc-custom`. Commit message: `[FEAT] reopen a task's Cline session instead of failing a restored send`. Task worktree stayed detached at `95e7f542` with commit on top; nothing force-pushed; no destructive commands.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` still needs user reconcile.** Clean but diverged (~5 ahead / 1 behind at push time — re-check, don't quote). `git merge --ff-only origin/rkc-custom` correctly refused, changed nothing. Fix is theirs: `git pull --rebase` (or top bar `⇅`), then root `npm run build`, then restart `kanban`. Server/runtime code, so only live after that.
- **Other outstanding:** `npm install` in that checkout (lockfiles changed; use `npm install`, **not** `npm ci` — merged lockfile came from upstream branch tree). Offered, unconfirmed: bump `js-yaml` override floor (was `>=4.3.1 <5`).
- Latest batch contained **only verbatim replays** of the pending memory-commit-hygiene plan — no new user input, no files touched. Both pending plans below are still awaiting answers.
- Earlier work shipped to `origin/rkc-custom`:
  1. Cline chat **transcript-loading state** → `3d531b3f` (14 files, +328/−37; pre-commit biome + `tsc` + 995 fast tests).
  2. **Chat draft durability + transcript resilience + connection grace** → worktree `95e7f542`, pushed as `6ab968aa` via cherry-pick from scratch checkout (direct push rejected non-fast-forward; two conflicts resolved keeping both sides). Scratch worktree removed.
  3. **“Preparing worktree…” card indicator** → `a182b079` (FF `43dd700c..a182b079`, 12 files).
  4. **Reopen a task's session instead of failing a restored send** → `fed246c0`.

## Pending plan — lock compromise crash (awaiting answers, nothing implemented)
Diagnosed, not written. Plan replayed several times; **no files changed, no approval yet.** Don't re-derive or re-send; stay silent if only replayed.
- **Symptom:** `kanban` process dies outright during a restore-from-Done (seen on project `casabot-manager`). Error: `code: 'ECOMPROMISED'`, `syscall: 'stat'`, `path: <commondir>/kanban-base-branch-sync.lock`.
- **Root cause:** `proper-lockfile`'s default `onCompromised` *throws from a timer callback* → uncaught exception; there is **no** `process.on("uncaughtException")` anywhere in the runtime (verified) → Node exits.
- `src/fs/locked-file-system.ts` `createLockOptions
