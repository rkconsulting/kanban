# Kanban project memory

## Working with the user
- **Plan first on feature work:** inspect the codebase, present a concrete plan naming exact files/line refs/invariants, then stop for explicit approval before any write tool or file edit. The user says when to implement.
- Expect design input beyond the literal ask: sketch what else belongs, then converge; do not implement extras unasked.
- End plans with the behaviour changes needing an explicit yes/no, plus numbered questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then Phase 1. Answers arrive as short directives — once the user has spoken, implement rather than re-plan.
- **Never commit or push without an explicit go-ahead.** Ask; leave the branch untouched if the user wants to verify visually first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report the exact state and the fix command. In this task worktree: forward-only (`git merge --ff-only`), never checkout/switch/reset/stash/clean.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes.
- When a fix appears to do nothing, verify the running process and asset path before theorising; the user expects evidence from real seams.
- Do not touch the dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in a “what's missing from the branch” sweep; upstream contributors' commits (e.g. James Arlen) are not ours.
- Ask before running validation suites (biome/typecheck/tests).
- Commit titles in this fork use a bracketed prefix, e.g. `[FEAT] …`; memory chores land as `chore(memory): update project memory`.
- Harness appends `GIT_STATUS:` / `KANBAN_STATUS:` to some turns — boilerplate reporting, not new work. Never report `committed`/`pushed` for a turn that only planned or investigated.

## Session state — READ THIS FIRST
- **No implementation in flight; one plan awaiting approval.** The worktree-preparing indicator feature is **implemented, verified, committed and pushed**.
  - Commit `a182b079a3b453f13a796f6550456709f7a6b69e` — `[FEAT] show a card preparing its worktree while restore, start or resume runs` (12 files), pushed to `origin/rkc-custom` as a fast-forward `43dd700c..a182b079`.
  - Pre-commit hook ran and passed (biome on staged files, `tsc` typecheck, `test:fast` 995 tests).
- **New, unapproved plan:** show a loading state in the Cline chat transcript while persisted history loads. No files changed. Awaiting answers to the label/timing/thinking-footer questions. Details below.
- **Local `rkc-custom` checkout needs the user's reconcile.** `/Users/rob/dev/projects/kanban` is clean but diverged: 4 local `chore(memory)` commits ahead (`a42d162e`, `5bd4dc67`, `03fd8ede`, `e2b0a14c`) and 1 behind (`a182b079`). HEAD is still `a42d162e`; `merge --ff-only` refused and wrote nothing. Fix is theirs: `git pull --rebase` (or the top bar's `⇅` control), then `npm run build` (not `web:build` — the linked CLI serves `dist/web-ui`) and a browser reload.
- **Outstanding, awaiting a user message:**
  1. `npm install` in `/Users/rob/dev/projects/kanban` — lockfiles changed twice and `node_modules` is symlinked from that checkout (outside this task). Use `npm install`, **not `npm ci`**: the merged lockfile came from the upstream branch's tree. Typecheck/fast tests pass on the current install.
  2. Offered, unconfirmed: bump the `js-yaml` override floor (was `>=4.3.1 <5`).

## Proposed feature (unapproved): transcript loading state
- **Root cause:** clicking a task (or restoring from Done) mounts the Cline chat panel; it calls `onLoadMessages` → `runtime.getTaskChatMessages` to hydrate persisted SDK history. On long tasks this is slow and the transcript body renders nothing, so the pane looks frozen.
- `web-ui/src/hooks/use-cline-chat-session.ts` already tracks an internal `isLoading` for the history load but **does not return it**; it is folded into `isSending` (`isSending: isSending || isLoading`), which only disables the composer’s send button. No loader is rendered anywhere.
- `web-ui/src/components/detail-panels/cline-agent-chat-panel.tsx` renders `ClineThinkingIndicator` (“Thinking...”) only when `summary.state === "running"`. Idle/old tasks and restores are not running, so nothing appears. The user’s memory of “a spinner before” is the Thinking indicator, not a history loader.
- **Proposed plan (if approved):**
  1. `use-cline-chat-session.ts`: add `isLoadingHistory: boolean`; lazily initialise `isLoading` as `Boolean(onLoadMessages)` so the loader renders on first paint; keep `isSending: isSending || isLoading` unchanged.
  2. `web-ui/src/hooks/use-cline-chat-panel-controller.ts`: expose `isLoadingTranscript = isLoadingHistory && messages.length === 0` (does not cover streaming content arriving before history).
  3. New `web-ui/src/components/detail-panels/cline-transcript-loading.tsx`: centered `Spinner` from `@/components/ui/spinner` + muted label, `role="status"`, `aria-live="polite"`.
  4. `cline-chat-message-list.tsx`: add `loading?: boolean`; both `ScrollableMessageList` and `VirtualizedMessageList` render the loader in the flex body when `loading && messages.length === 0`; virtualized wrapper becomes a flex column. No behavior change when false/undefined.
  5. `cline-agent-chat-panel.tsx`: pass `loading={isLoadingTranscript}`; suppress the “Thinking...” footer while loading (avoid double spinner); keep the credit-limit notice.
  - Both hosting surfaces (task detail view and home sidebar chat) get it automatically since they share the panel/controller.
  6. Tests: `use-cline-chat-session`, `cline-agent-chat-panel`, `cline-chat-message-list`, `use-cline-chat-panel-controller` — deferred `onLoadMessages`, assert loader before resolve and message after.
  7. Docs: `STRUCTURE.md` chat data-flow invariants (~lines 843–861); optionally one line in `AGENTS.md`.
- **Open decisions:** label wording (default “Loading transcript…” vs “Loading conversation…” / “Restoring transcript…”); immediate show vs ~150 ms delayed show to avoid flicker (recommend immediate); suppress Thinking footer (default yes); match any remembered spinner style.
- Verification on go-ahead: targeted tests first, then `npm --prefix web-ui run typecheck` and `npm --prefix web-ui run test`.

## Shipped feature: “Preparing worktree…” card indicator
Durable behaviour and invariants (also recorded in `AGENTS.md`):
- **One client-side pending map covers every “a session is being opened” wait.** In `web-ui/src/hooks/use-board-interactions.ts`: `pendingTaskSessionById` (ref + state; renamed from `resumeSessionLoadingById`) plus a shared `setTaskSessionPending(taskId, isPending)` next to `setTaskMoveToTrashLoading`.
- Wrapped around three waits, each with a re-entrancy guard and a `finally` clear (failure must not leave a permanent spinner):
  - `resumeTaskFromTrash` — restore from Done, via the `RotateCcw` button **and** the Done→Review drag.
  - `kickoffTaskInProgress` — Backlog → In Progress.
  - `handleResumeTaskSession` — resume after a restart.
- **Card surface:** `web-ui/src/components/board-card.tsx` takes `isPreparingWorktree?: boolean`. It renders `<Spinner size={12} />` first in `renderStatusMarker()` (so a Review card spins — a restored card keeps its old `interrupted` summary and never gets `running`), sets the activity line to `Preparing worktree…`, and disables the card's Done / Commit + Push / Open PR buttons.
- **Never fake `sessionSummary.state`.** The flag is purely client-side; “spinner means an agent is running for this card” still holds everywhere else. Keep it a primitive prop so `BoardCard`'s `memo` (O(1)-in-card-count rule in `AGENTS.md`) keeps working.
- **Threaded to both card mounts** (home board stays mounted behind the detail view): `App.tsx` → `KanbanBoard` → `BoardColumn` → `BoardCard`, and `CardDetailView` → `ColumnContextPanel`. New reopen paths must set the same map.
- Detail action row's Resume Session button now spins during a restore because it reads the same map.
- Deliberately left alone: drag still works on a card mid-restore (harmless); the label is a single generic string — per-phase progress would need streaming progress out of `ensureTaskWorktreeIfDoesntExist` (logged as a future improvement in `TODO.md`).

## Replayed noise — do not re-derive or re-litigate
- Replayed verbatim many times: (a) the “Implemented and verified, nothing committed” report (7×) — **stale, it is committed/pushed**; (b) the “Commit and push done / local checkout skipped / `git pull --rebase` follow-up” report (many×) — matches reality, no need to repeat it; (c) the restore-feedback **plan** (5×) — superseded by the shipped implementation; (d) the earlier “Done — merged and pushed / 7 floors / 0 conflicts” report, the post-worktree-merge “17 conflicts / validation” report, and the upstream branch survey. Oldest replays (restart plan, “restart moves cards to Done”, Option A vs B) are pre-ship history with stale line refs.
- **The transcript-loading plan has now replayed ~6× verbatim.** It is a pending proposal only; do not re-derive it, do not treat it as implemented, and wait for the user’s answers before touching files.

## Architecture notes / gotchas
- **Restore is slow by design, not blocked:** restoring a Done card rebuilds the worktree in `ensureTaskWorktreeIfDoesntExist` (`src/workspace/task-worktree.ts:434`) — staging dir + rename swap, `git worktree add`, patch/HEAD replay, ignored-path mirror (`node_modules` symlinks), linked-checkout restore, `git worktree repair` + readiness probe — then boots the agent session in `startTaskSession(task, { resumeFromTrash: true })`. Restore stays optimistic-move-then-revert; only feedback was added around it.
- Runtime work is async `runGit`; only `detectGitRepositoryInfo`/`resolveWorkspacePath` use cached `spawnSync` — so slowness is not an event-loop stall.
- `IMPLEMENT.md` holds GOAL/ANALYSIS/IMPLEMENTATION during a task and is cleared to idle at completion; shipped items go in `TODO.md`; `STRUCTURE.md` only changes when files are added.
- Dogfood/visual checks: this worktree has no `web-ui/dist`, so use `npm run web:dev` (vite on 4173, proxied to `KANBAN_RUNTIME_PORT`, default 3484). The linked CLI needs `npm run build`.

## Commands & verification
- `npm --prefix web-ui run typecheck`; root `npm run typecheck`.
- `npm --prefix web-ui run test` (last full run: 662 passed / 93 files); `npm run test:fast` (995 passed / 100 files).
- `npm run lint` and `npx @biomejs/biome check .` (615 files clean).
- Run targeted test files first when iterating: `board-card.test.tsx`, `use-board-interactions.test.tsx`; for the proposed transcript work: `cline-agent-chat-panel.test.tsx`, `use-cline-chat-session.test.tsx`, `cline-chat-message-list.test.tsx`, `use-cline-chat-panel-controller.test.tsx`.
