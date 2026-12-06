# Kanban project memory

## Working with the user
- **Plan first on feature work:** inspect the codebase, present a concrete plan naming exact files/line refs/invariants, then stop for explicit approval before any write tool or file edit. The user says when to implement.
- **Send a plan once, then wait.** A repeated identical plan adds nothing; silence is not approval. If a batch contains only replays of an already-delivered plan, do not re-derive, re-plan, re-report, or touch files — stay quiet and keep memory current.
- Expect design input beyond the literal ask: sketch what else belongs, then converge; do not implement extras unasked.
- End plans with the behaviour changes needing an explicit yes/no, plus numbered questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Answers arrive as short directives — once the user has spoken, implement rather than re-plan.
- **Never commit or push without an explicit go-ahead.** Ask; leave the branch untouched if the user wants to verify visually first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report the exact state and the fix command. In this task worktree: forward-only (`git merge --ff-only`), never checkout/switch/reset/stash/clean.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes.
- When a fix appears to do nothing, verify the running process and asset path before theorising; the user expects evidence from real seams.
- Do not touch the dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in a "what's missing from the branch" sweep; upstream contributors' commits (e.g. James Arlen) are not ours.
- Ask before running validation suites (biome/typecheck/tests).
- Commit titles in this fork use a bracketed prefix, e.g. `[FEAT] …`; memory chores land as `chore(memory): update project memory`.
- Harness appends `GIT_STATUS:` / `KANBAN_STATUS:` to some turns — boilerplate reporting, not new work. Never report `committed`/`pushed` for a turn that only planned or investigated.

## Session state — READ THIS FIRST
- **No implementation in flight; one plan awaiting approval, and the user has been silent through many turns (latest batch again had no user message — only replays).** Do not start coding the transcript loader until the user answers.
- Shipped: the worktree-preparing indicator feature — **implemented, verified, committed and pushed.**
  - Commit `a182b079a3b453f13a796f6550456709f7a6b69e` — `[FEAT] show a card preparing its worktree while restore, start or resume runs` (12 files), pushed to `origin/rkc-custom` as fast-forward `43dd700c..a182b079`. Pre-commit hook passed (biome, `tsc`, `test:fast` 995 tests).
- **New, unapproved plan:** transcript loading state while persisted Cline history loads. No files changed.
- **Local `rkc-custom` checkout needs the user's reconcile.** `/Users/rob/dev/projects/kanban` is clean but diverged: 4 local `chore(memory)` commits ahead (`a42d162e`, `5bd4dc67`, `03fd8ede`, `e2b0a14c`), 1 behind (`a182b079`). HEAD still `a42d162e`; `merge --ff-only` refused and wrote nothing. Fix is theirs: `git pull --rebase` (or the top bar's `⇅`), then `npm run build` (not `web:build` — the linked CLI serves `dist/web-ui`) and a browser reload.
- **Outstanding, awaiting a user message:**
  1. `npm install` in `/Users/rob/dev/projects/kanban` — lockfiles changed twice and `node_modules` is symlinked from that checkout (outside this task). Use `npm install`, **not `npm ci`**: the merged lockfile came from the upstream branch's tree. Typecheck/fast tests currently pass.
  2. Offered, unconfirmed: bump the `js-yaml` override floor (was `>=4.3.1 <5`).

## Proposed feature (unapproved): transcript loading state
Fully specified below — **do not re-derive or re-send it**; wait for answers.
- **Root cause:** opening a task (or restoring from Done) mounts the Cline chat panel → `onLoadMessages` → `runtime.getTaskChatMessages` hydrates persisted SDK history. Slow on long tasks and the transcript body renders nothing, so the pane looks frozen.
- `web-ui/src/hooks/use-cline-chat-session.ts` keeps an internal `isLoading` for that load (~line 47) but **does not return it**; it is folded into `isSending` (`isSending || isLoading`, ~line 171), which only disables the composer send button. No loader is rendered anywhere.
- `cline-agent-chat-panel.tsx` (~line 408) renders `ClineThinkingIndicator` ("Thinking...") only when `summary.state === "running"` — idle/old tasks and restores never show it. The user's "spinner I saw before" is that indicator, not a history loader.
- **Plan if approved:**
  1. `use-cline-chat-session.ts`: add `isLoadingHistory: boolean` to the result; lazy-init `useState(() => Boolean(onLoadMessages))` so it shows on first paint; leave `isSending: isSending || isLoading` unchanged.
  2. `use-cline-chat-panel-controller.ts`: expose `isLoadingTranscript = isLoadingHistory && messages.length === 0` (does not cover streaming content arriving before history).
  3. New `web-ui/src/components/detail-panels/cline-transcript-loading.tsx`: centered `Spinner` from `@/components/ui/spinner` + muted label, `role="status"`, `aria-live="polite"`, ~15 lines.
  4. `cline-chat-message-list.tsx`: add `loading?: boolean`; both `ScrollableMessageList` and `VirtualizedMessageList` render the loader in the flex body when `loading && messages.length === 0`; virtualized wrapper becomes a flex column. No change when false/undefined.
  5. `cline-agent-chat-panel.tsx`: pass `loading={isLoadingTranscript}`; suppress "Thinking..." footer while loading (avoid double spinner); keep the credit-limit notice.
  - Both hosting surfaces (task detail view, home sidebar chat) get it automatically — they share the panel/controller.
  6. Tests: `use-cline-chat-session`, `cline-agent-chat-panel`, `cline-chat-message-list`, `use-cline-chat-panel-controller` — deferred `onLoadMessages`, assert loader before resolve and message after.
  7. Docs: `STRUCTURE.md` chat data-flow invariants (~lines 843–861); optionally one line in `AGENTS.md`.
- **Open decisions:** label wording (default "Loading transcript…" vs "Loading conversation…" / "Restoring transcript…"); immediate show vs ~150 ms delayed show (recommend immediate); suppress Thinking footer (default yes); match any remembered spinner style.
- Verification on go-ahead: targeted tests first, then `npm --prefix web-ui run typecheck` and `npm --prefix web-ui run test`.

## Shipped feature: "Preparing worktree…" card indicator
Durable behaviour and invariants (also recorded in `AGENTS.md`):
- **One client-side pending map covers every "a session is being opened" wait.** In `web-ui/src/hooks/use-board-interactions.ts`: `pendingTaskSessionById` (ref + state; renamed from `resumeSessionLoadingById`) plus a shared `setTaskSessionPending(taskId, isPending)` next to `setTaskMoveToTrashLoading`.
- Wrapped around three waits, each with a re-entrancy guard and a `finally` clear (failure must not leave a permanent spinner):
  - `resumeTaskFromTrash` — restore from Done, via the `RotateCcw` button **and** the Done→Review drag.
  - `kickoffTaskInProgress` — Backlog → In Progress.
  - `handleResumeTaskSession` — resume after a restart.
- **Card surface:** `web-ui/src/components/board-card.tsx` takes `isPreparingWorktree?: boolean`. It renders `<Spinner size={12} />` first in `renderStatusMarker()` (so a Review card spins — a restored card keeps its old `interrupted` summary and never gets `running`), sets the activity line to `Preparing worktree…`, and disables the card's Done / Commit + Push / Open PR buttons.
- **Never fake `sessionSummary.state`.** The flag is purely client-side; "spinner means an agent is running for this card" still holds everywhere else. Keep it a primitive prop so `BoardCard`'s `memo` (`AGENTS.md`) keeps working.
- **Threaded to both card mounts** (home board stays mounted behind the detail view): `App.tsx` → `KanbanBoard` → `BoardColumn` → `BoardCard`, and `CardDetailView` → `ColumnContextPanel`.
- Detail action row's Resume Session button spins during a restore because it reads the same map.
- Deliberately left alone: drag still works on a card mid-restore (harmless); the label is a single generic string — per-phase progress would need streaming progress out of `ensureTaskWorktreeIfDoesntExist` (logged as a future improvement in `TODO.md`).

## Replayed noise — do not re-derive or re-litigate
- Replayed verbatim many times: (a) the "Implemented and verified, nothing committed" report (7×) — **stale, it is committed/pushed**; (b) the "Commit and push done / local checkout skipped / `git pull --rebase` follow-up" report — matches reality, no need to repeat; (c) the restore-feedback **plan** (5×) — superseded by the shipped implementation; (d) the earlier "Done — merged and pushed / 7 floors / 0 conflicts" report, the post-worktree-merge "17 conflicts / validation" report, and the upstream branch survey. Oldest replays (restart plan, "restart moves cards to Done", Option A vs B) are pre-ship history with stale line refs.
- **The transcript-loading plan has replayed verbatim many dozens of times (~105× as of this batch: another ~8 identical copies including the same 3 behaviour questions, still no user message).** It is a pending proposal only — not implemented. Do not re-send, do not re-derive, do not touch files; the spec above is complete. Wait for the user's answers to the wording/timing questions.

## Architecture notes / gotchas
- **Restore is slow by design, not blocked:** restoring a Done card rebuilds the worktree in `ensureTaskWorktreeIfDoesntExist` (`src/workspace/task-worktree.ts:434`) — staging dir + rename swap, `git worktree add`, patch/HEAD replay, ignored-path mirror (`node_modules` symlinks), linked-checkout restore, `git worktree repair` + readiness probe — then boots the agent session in `startTaskSession(task, { resumeFromTrash: true })`. Restore stays optimistic-move-then-revert; only feedback was added.
- Runtime work is async `runGit`; only `detectGitRepositoryInfo`/`resolveWorkspacePath` use cached `spawnSync` — slowness is not an event-loop stall.
- `IMPLEMENT.md` holds GOAL/ANALYSIS/IMPLEMENTATION during a task and is cleared to idle at completion; shipped items go in `TODO.md`; `STRUCTURE.md` only changes when files are added.
- Dogfood/visual checks: this worktree has no `web-ui/dist`, so use `npm run web:dev` (vite on 4173, proxied to `KANBAN_RUNTIME_PORT`, default 3484). The linked CLI needs `npm run build`.

## Commands & verification
- `npm --prefix web-ui run typecheck`; root `npm run typecheck`.
- `npm --prefix web-ui run test` (last full run: 662 passed / 93 files); `npm run test:fast` (995 passed / 100 files).
- `npm run lint` and `npx @biomejs/biome check .` (615 files clean).
- Targeted test files first when iterating: `board-card.test.tsx`, `use-board-interactions.test.tsx`; for the proposed transcript work: `cline-agent-chat-panel.test.tsx`, `use-cline-chat-session.test.tsx`, `cline-chat-message-list.test.tsx`, `use-cline-chat-panel-controller.test.tsx`.
