# Kanban project memory

## Working with the user
- **Plan first on feature work:** inspect codebase, present concrete plan naming exact files/line refs/invariants, then stop for explicit approval before any write/edit. User says when to implement.
- **Send a plan once, then wait.** Repeating an identical plan/report adds nothing; silence is not approval. If a batch only replays an already-delivered plan/report, do not re-derive, re-plan, re-report, or touch files — just keep memory current.
- Expect design input beyond the literal ask: sketch what else belongs, then converge; do not implement extras unasked.
- End plans with behaviour changes needing explicit yes/no, plus numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Answers arrive as short directives — once the user has spoken, implement rather than re-plan.
- **Never commit or push without explicit go-ahead.** Ask; leave branch untouched if user wants visual verification first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report exact state and fix command. In this task worktree: forward-only (`git merge --ff-only`), never checkout/switch/reset/stash/clean.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes.
- When a fix appears to do nothing, verify the running process and asset path before theorising; user expects evidence from real seams.
- Do not touch dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in a "what's missing from the branch" sweep; upstream contributors' commits (e.g. James Arlen) are not ours.
- Ask before running validation suites (biome/typecheck/tests); plans list exact suites and wait for go-ahead.
- Commit style: bracketed prefixes `[FEAT] …`, `[UPD] …` (bare `chore(...)` is off-convention).

## Session state — READ THIS FIRST
- **Nothing is uncommitted here.** The "reopen a task's Cline session instead of failing a restored send" fix is approved, implemented, validated, committed and pushed as **`fed246c07052133f8e804816c5d9711bfc6516ec`** — a **direct fast-forward** `6ab968aa..fed246c0` on `origin/rkc-custom`. The task worktree stayed detached at `95e7f542` with the commit on top; nothing force-pushed, no destructive commands.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` still needs the user's reconcile.** Clean but diverged (~5 ahead / 1 behind `origin/rkc-custom`, measured at push time — re-check, don't quote stale numbers). `git merge --ff-only origin/rkc-custom` correctly refuses. Fix is theirs: `git pull --rebase` (or the top bar's `⇅`), then root `npm run build`, then restart `kanban`. This fix is server/runtime code, so it is only live after that.
- **Other outstanding items:** `npm install` in that checkout (lockfiles changed; use `npm install`, **not** `npm ci`). Offered, unconfirmed: bump the `js-yaml` override floor (was `>=4.3.1 <5`).
- Shipped to `origin/rkc-custom` (all done, do not revisit):
  1. Cline chat **transcript-loading state** → `3d531b3f`.
  2. **Chat draft durability + transcript resilience + connection grace** → `6ab968aa` (cherry-picked from worktree `95e7f542`, two conflicts resolved keeping both sides).
  3. **"Preparing worktree…" card indicator** → `a182b079` (FF `43dd700c..a182b079`).
  4. **Reopen a task's session instead of failing a restored send** → `fed246c0`.

## Open item — memory-commit hygiene (plan delivered, awaiting answers)
Analysis-only plan sent; **no files changed, nothing approved yet.** Don't re-send it.
- **Finding:** memory commits are driven solely by the consolidation scheduler — see "Project memory subsystem" below. Up to ~12 commits/hour during an active session, **one per project per 5 min**, none when idle. No config knob today.
- **Proposed:** change `PROJECT_MEMORY_COMMIT_MESSAGE` to `[UPD] …`, and **amend** rather than append when HEAD is a memory commit, to collapse consecutive memory commits.
- Planned approach (files: `src/memory/project-memory-commit.ts`, `test/runtime/memory/project-memory-commit.test.ts`, plus `AGENTS.md`/`STRUCTURE.md`/`docs/architecture.md`/`TODO.md` entries):
  - Detect a memory commit by changed-file set == `{ .kanban/memory.md }` (message-agnostic; can never fold into real work).
  - Safety guard: resolve `@{upstream}`; if HEAD is not an ancestor of it (i.e. already pushed) → **do not amend**, fall back to the current path-limited `git commit`. Also skip when `HEAD~1` doesn't exist.
  - Use `git commit --amend --no-verify -m MSG -- .kanban/memory.md` (partial amend keeps other staged work staged); reuse the existing `index.lock` one-shot retry.
  - Keep `ProjectMemoryCommitResult` / `runtimeProjectMemoryJobResponseSchema` shape unchanged.
- **Open forks:** (1) exact wording after `[UPD]`; (2) keep the pushed-history guard (recommended) vs amend unconditionally; (3) leave 5-min cadence as-is vs make it configurable; (4) keep toast/result shape vs add optional `amended` flag.

## Project memory subsystem (durable facts)
- `src/server/runtime-server.ts:150` starts `startMemoryConsolidationScheduler({ listWorkspaces })` with **no `intervalMs` override** → `DEFAULT_INTERVAL_MS = 5 * 60 * 1000`, an `unref`'d `setInterval` (`src/memory/project-memory-scheduler.ts:27,85`); interval injectable only in tests.
- Each tick calls `consolidateProjectMemory` for every managed workspace with a path (`project-memory-scheduler.ts:71`). A commit happens only if: consolidation enabled for the project, new archived turn history past the per-task watermark (`readArchiveEntriesSince`), LLM returns non-empty content, and the rewritten `memory.md` actually differs (`no_memory_changes` otherwise — `project-memory-commit.ts:92-95`).
- The dialog's "Consolidate now" / "Compact now" buttons also commit (`src/trpc/memory-api.ts:151-158`).
- Commit message constant: `PROJECT_MEMORY_COMMIT_MESSAGE` at `src/memory/project-memory-commit.ts:25`.

## Shipping/rebuild mechanics (learned the hard way)
- The globally linked `kanban` executable loads **compiled `dist/*.js` once at startup**. Server/runtime changes (`src/cline-sdk/…`, `src/trpc/…`, `src/memory/…`) need: code in `dist/` **and** a process restart. Editing `dist/` under a live process does nothing.
- Root **`npm run build`** runs `web:build` + `node scripts/build.mjs` + copies `dist/web-ui` — this is the dogfood path. `npm run web:build` alone is **not** enough.
- `npm run dev` = `
