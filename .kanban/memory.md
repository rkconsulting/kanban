# Kanban project memory

## Working with the user
- **Plan first on feature work:** inspect the codebase, present a concrete plan naming exact files/line refs/invariants, then stop for explicit approval before any write tool or file edit. The user says when to implement.
- **Send a plan once, then wait.** Repeating an identical plan/report adds nothing; silence is not approval. If a batch contains only replays of an already-delivered plan or report, do not re-derive, re-plan, re-report, or touch files — stay quiet and keep memory current.
- Expect design input beyond the literal ask: sketch what else belongs, then converge; do not implement extras unasked.
- End plans with the behaviour changes needing an explicit yes/no, plus numbered questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Answers arrive as short directives — once the user has spoken, implement rather than re-plan.
- **Never commit or push without an explicit go-ahead.** Ask; leave the branch untouched if the user wants to verify visually first.
- Never rewrite/rebase the user's own commits in their main checkout; if diverged, report exact state and the fix command. In this task worktree: forward-only (`git merge --ff-only`), never checkout/switch/reset/stash/clean.
- Before pushing, confirm what the commit lands on top of `origin`, not just that it applied — a stale-base commit can silently revert newer changes.
- When a fix appears to do nothing, verify the running process and asset path before theorising; the user expects evidence from real seams.
- Do not touch the dependency tree/lockfile unasked — offer options and a recommendation.
- **Author filter:** only our-author commits count in a "what's missing from the branch" sweep; upstream contributors' commits (e.g. James Arlen) are not ours.
- Ask before running validation suites (biome/typecheck/tests).

## Session state — READ THIS FIRST
- **No uncommitted work remains in this task worktree.** Both pending changes are shipped to `origin/rkc-custom`:
  1. Cline chat **transcript-loading state** → origin commit `3d531b3f`.
  2. **chat draft durability + transcript resilience + connection grace** → worktree commit `95e7f5426ed5597da0b213f76660c6d9e989800e`, pushed as **`6ab968aaefdac5146a7bffaacfcf33bd991501f4`** (`3d531b3f..6ab968aa`). Direct push was rejected as non-fast-forward, so it landed **via cherry-pick from a scratch checkout**; two conflicts (`use-cline-chat-panel-controller.ts`, `use-cline-chat-session.test.tsx`) were resolved keeping **both** sides — transcript loading (`isLoadingHistory`/`isLoadingTranscript`) *and* the draft/union changes, plus both test files. Scratch worktree removed.
- Shipped earlier: worktree-preparing indicator — `a182b079a3b453f13a796f6550456709f7a6b69e`, pushed as fast-forward `43dd700c..a182b079` (12 files; pre-commit biome, `tsc`, `test:fast` 995 tests).
- Task worktree is **detached at `95e7f542`** (never moved onto a branch; no destructive commands run). Don't act on it further without a user request.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` needs the user's reconcile.** Clean but diverged: **42 local commits ahead, 2 behind `origin/rkc-custom`**; HEAD `cc8f3d96`; `git merge --ff-only` refused and wrote nothing. Fix is theirs: `git pull --rebase` (or the top bar's `⇅`), then root `npm run build` (not `web:build` — the linked CLI serves `dist/web-ui`) and a browser reload.
- **Other outstanding items:** `npm install` in that checkout (lockfiles changed). Use `npm install`, **not `npm ci`** — the merged lockfile came from the upstream branch's tree. Offered, unconfirmed: bump the `js-yaml` override floor (was `>=4.3.1 <5`).

## Shipped: chat draft durability + transcript resilience + connection grace
Root cause of both user symptoms: **in-memory state destroyed by a hard unmount**, plus a reconnect wiping the live chat buffer. `App.tsx` returned `<RuntimeDisconnectedFallback/>` the instant `isRuntimeDisconnected` flipped (a single socket close sets it in `runtime-state-stream-reducer.ts`), unmounting board, detail view and composer.
- **Fix A — draft persistence.** `web-ui/src/storage/composer-draft-store.ts` on the existing `local-storage-store.ts` helpers; new `LocalStorageKey.ComposerDrafts`. Per-task scope `${workspaceId}:${taskId}`, restored on mount/task-switch, debounced writes, flushed on unmount, cleared only on a successful send. Also fixes a latent bug: the draft bled from one card into the next (panel isn't keyed by `taskId`; the controller never reset `draft` on task change). Text only.
- **Fix B — transcript resilience.** `web-ui/src/runtime/use-runtime-state-stream.ts` resets the chat message store only on a real `currentProjectId` change, not a same-workspace reconnect `snapshot`. `use-cline-chat-session.ts`'s post-send fallback **unions** loaded history with the local list (`mergeTaskChatMessages`) instead of replacing it, so an optimistic/just-sent bubble can't be dropped. Keep the `[taskId] → []` reset and the explicit `/clear` reset.
- **Fix C — connection grace.** `web-ui/src/hooks/use-connection-grace.ts` (delayed-show, same pattern as `use-stable-loading`) + `web-ui/src/components/reconnecting-banner.tsx`. A brief outage keeps the whole workspace mounted under a non-blocking "Reconnecting…" pill; only a sustained (~2.5 s) outage swaps in `<RuntimeDisconnectedFallback />`. The draft flushes on that unmount and restores on reconnect.
- Docs updated: `STRUCTURE.md` (chat-streaming invariants), `AGENTS.md` (why not to map `isRuntimeDisconnected` straight to an early return), `TODO.md` (shipped), `IMPLEMENT.md` reset to idle.
- Validation: `npm --prefix web-ui run typecheck` clean; `npm --prefix web-ui run test` **672 passed / 95 files**; biome clean on touched files. New tests: `composer-draft-store.test.ts`, `use-connection-grace.test.tsx`, controller restore/isolation/clear-on-send, chat-session union.
- **Deferred deliberately:** attached-image draft persistence (base64 blobs, much bigger job), and a durable client-side "pending outgoing" message for a turn aborted before it reached the persisted SDK session after a runtime *process* restart.

## Shipped: transcript loading state
- **Root cause:** opening a task (or restoring from Done) mounts the Cline chat panel → `onLoadMessages` → `runtime.getTaskChatMessages` hydrates persisted SDK history. Slow on long tasks; the transcript body rendered nothing, so the pane looked frozen. The spinner seen before is `ClineThinkingIndicator` ("Thinking..."), only rendered when `summary.state === "running"`. `useClineChatSession` already tracked an internal `isLoading` but folded it into `isSending`, so it only disabled the send button.
- `web-ui/src/hooks/use-cline-chat-session.ts` — internal `isLoading` lazy-initialised from `Boolean(onLoadMessages)`, exposed as `isLoadingHistory` on `UseClineChatSessionResult`. `isSending: isSending || isLoading` unchanged, so `canSend` still blocks sending mid-load.
- `web-ui/src/hooks/use-stable-loading.ts` *(new)* — anti-flicker hook: indicator appears only if loading outlasts **150 ms** and, once shown, stays at least **300 ms**. Fast loads show nothing. User chose delayed-show over immediate; values are tunable defaults in that file.
- `use-cline-chat-panel-controller.ts` — exposes `isLoadingTranscript = useStableLoading(isLoadingHistory && messages.length === 0)`; covers only an *empty* transcript and never hides an early streamed message (late-merge path).
- `web-ui/src/components/detail-panels/cline-transcript-loading.tsx` *(new)* — spinner + `Loading transcript…` header with muted subline (`Fetching this task's conversation history`); `role="status"`, `aria-live="polite"`.
- `cline-chat-message-list.tsx` — new `loading?: boolean`; renders the placeholder in place of the scroller in **both** `VirtualizedMessageList` and `ScrollableMessageList` branches when `loading && messages.length === 0`.
- `cline-agent-chat-panel.tsx` — passes `loading={isLoadingTranscript}` and suppresses the "Thinking..." footer while loading (no double spinner); credit-limit notice kept.
- Both hosting surfaces (task detail view, home sidebar chat) get it automatically — they share panel/controller. First-open and restore-from-Done both covered.
- Docs: `AGENTS.md` and chat data-flow invariants in `STRUCTURE.md` (~lines 843–861).

## Shipped: "Preparing worktree…" card indicator
- **One client-side pending map covers every "a session is being opened" wait.** In `web-ui/src/hooks/use-board-interactions.ts`: `pendingTaskSessionById` (ref + state; renamed from `resumeSessionLoadingById`) plus a shared `setTaskSessionPending(taskId, isPending)` next to `setTaskMoveToTrashLoading`.
- Wrapped around three waits, each with a re-entrancy guard and `finally` clear (failure must not leave a permanent spinner): `resumeTaskFromTrash` (Done→Review via `RotateCcw` and via drag), `kickoffTaskInProgress` (Backlog→In Progress), `handleResumeTaskSession` (resume after restart).
- **Card surface:** `web-ui/src/components/board-card.tsx` takes `isPreparingWorktree?: boolean`, renders `<Spinner size={12} />` first in `renderStatusMarker()` (a Review card spins — a restored card keeps its old `interrupted` summary and never gets `running`), sets the activity line to `Preparing worktree…`, and disables Done / Commit + Push / Open PR.
- **Never fake `sessionSummary.state`.** The flag is purely client-side; "spinner means an agent is running for this card" still holds everywhere else. Keep it a primitive prop so `BoardCard`'s `memo` (`AGENTS.md`) keeps working.
- Threaded to both card mounts (home board stays mounted behind the detail view): `App.tsx` → `KanbanBoard` → `BoardColumn` → `BoardCard`, and `CardDetailView` → `ColumnContextPanel`. The detail action row's Resume Session button spins via the same map.
- Left alone on purpose: drag still works on a card mid-restore; the label is one generic string — per-phase progress would need `ensureTaskWorktreeIfDoesntExist` to stream progress (logged in `TODO.md`).

## Replayed noise — do not re-derive or re-litigate
- **Latest batch is 100% one replay:** the transcript-loading "Done — implemented, typechecked, tested, and linted … Want me to commit and push this to `rkc-custom`?" report, repeated verbatim. It is **stale on every count**: the work is **committed and pushed as `3d531b3f`**; "I have not committed" is false; its numbers ("668 / 94, was 662/93, +6") are pre-cherry-pick and superseded by **672 / 95**. No user message accompanied it — treat as noise, no action, no re-verification.
- **Two older dominant replays, both describing already-shipped work:**
  1. The **landing summary** ("Commit `95e7f542…` / Pushed `6ab968aa…` via cherry-pick / two conflicts resolved keeping both sides / local checkout skipped (42 ahead / 2 behind `cc8f3d96`) / follow-up `git pull --rebase` + root `npm run build` / scratch worktree removed / task worktree detached at `95e7f542`").
  2. The transcript-loading "Done — implemented …" report above (its plan also replayed hundreds of times before approval).
- Also still replayed: the "Done — the full fix is implemented and validated (uncommitted)…" A+B+C report — stale ("uncommitted" is false; pushed as `6ab968aa`; its "662, +10" test delta is stale; "Deferred (per your call)" listed defaults the user never confirmed).
- Older copies of the landing summary say the diverged checkout is 4 ahead / 1 behind — stale; it is **42 ahead / 2 behind**, HEAD `cc8f3d96`.
- Other replayed verbatim noise: (a) the "Implemented and verified, nothing committed" report for the worktree indicator — **stale, committed/pushed**; (b) the restore-feedback plan — superseded by the shipped implementation; (c) the earlier "Done — merged and pushed / 7 floors / 0 conflicts" report, the post-worktree-merge "17 conflicts / validation" report, and the upstream branch survey — historical. Oldest replays (restart plan, "restart moves cards to Done", Option A vs B) are pre-ship history with stale line refs.

## Architecture notes / gotchas
- **Restore is slow by design, not blocked:** restoring a Done card rebuilds the worktree in `ensureTaskWorktreeIfDoesntExist` (`src/workspace/task-worktree.ts:434`) — staging dir + rename swap, `git worktree add`, patch/HEAD replay, ignored-path mirror (`node_modules` symlinks), linked-checkout restore, `git worktree repair` + readiness probe — then boots the agent session in `startTaskSession(task, { resumeFromTrash: true })`. Restore stays optimistic-move-then-revert; only feedback was added.
- Runtime work uses async `runGit`; only `detectGitRepositoryInfo`/`resolveWorkspacePath` use cached `spawnSync` — slowness is not an event-loop stall.
- Chat transcript hydration (`getTaskChatMessages`) is a separate, also-slow seam; loading affordances must not fake `sessionSummary.state`.
- **Disconnect handling was coarse (now softened):** a single `socket.onclose` sets `isRuntimeDisconnected` (`runtime-state-stream-reducer.ts:205-211`), and `App.tsx:834` used to return `<RuntimeDisconnectedFallback />` immediately, unmounting the whole tree. The grace hook keeps the last snapshot rendered for ~2.5 s; anything held only in React state dies on a longer outage or a real reload — hence Fix A's localStorage draft.
- **Transcript sources are independent and resettable:** live deltas (union'd), server history (`getTaskChatMessages`, persisted SDK session, `cline-message-repository.ts`), and optimistic local bubbles. A canceled turn's user message is only pushed to the runtime's in-memory entry (`cline-task-session-service.ts:784-786`), so an abort before the model answers may exist in no durable source — the deferred gap.
- `IMPLEMENT.md` holds GOAL/ANALYSIS/IMPLEMENTATION during a task and is cleared to idle at completion; shipped items go in `TODO.md`; `STRUCTURE.md` only changes when files are added (or invariants genuinely change).
- Dogfood/visual checks: this worktree has no `web-ui/dist`, so use `npm run web:dev` (vite on 4173, proxied to `KANBAN_RUNTIME_PORT`, default 3484). The linked CLI needs root `npm run build`. A `web-ui/src` change is invisible until the built bundle is rebuilt or web:dev is used.

## Commands & verification
- `npm --prefix web-ui run typecheck`; root `npm run typecheck`.
- `npm --prefix web-ui run test` (last full run: **672 passed / 95 files**); `npm run test:fast` (995 passed / 100 files).
- `npm run lint` and `npx @biomejs/biome check .` (615 files clean).
- Targeted test files first when iterating: `board-card.test.tsx`, `use-board-interactions.test.tsx`; for chat/draft/transcript work: `cline-agent-chat-panel.test.tsx`, `use-cline-chat-session.test.tsx`, `cline-chat-message-list.test.tsx`, `use-cline-chat-panel-controller.test.tsx`, `use-stable-loading.test.tsx`, `composer-draft-store.test.ts`, `use-connection-grace.test.tsx`.
- Commit titles in this fork use a bracketed prefix, e.g. `[FEAT] …`; memory chores land as `chore(memory): update project memory`.
- If a push is rejected as non-fast-forward, rebase/cherry-pick onto the current `origin/rkc-custom` in a scratch checkout, resolve keeping both sides, and report the landed SHA plus the untouched local checkout state.
- Harness appends `GIT_STATUS:` / `KANBAN_STATUS:` to some turns — boilerplate, not new work. Never report `committed`/`pushed` for a turn that only planned, investigated, or implemented locally.
