# Kanban project memory

## Working with the user
- **Plan first on feature work:** inspect the codebase, present a concrete plan naming exact files/line refs/invariants, then stop for explicit approval before any write tool or file edit. The user says when to implement.
- **Send a plan once, then wait.** Repeating an identical plan/report adds nothing; silence is not approval. If a batch contains only replays of an already-delivered plan or report, do not re-derive, re-plan, re-report, or touch files — just keep memory current.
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
- **No uncommitted work remains in this task worktree.** All recent work is shipped to `origin/rkc-custom`:
  1. Cline chat **transcript-loading state** → origin commit `3d531b3f` (`ff6057ee..3d531b3f`, 14 files, +328/−37; pre-commit biome + `tsc` + 995 fast tests). This is the commit the stale "Done — implemented…" report describes.
  2. **chat draft durability + transcript resilience + connection grace** → worktree commit `95e7f5426ed5597da0b213f76660c6d9e989800e`, pushed as **`6ab968aaefdac5146a7bffaacfcf33bd991501f4`** (`3d531b3f..6ab968aa`). Direct push was rejected as non-fast-forward, so it landed **via cherry-pick from a scratch checkout**; two conflicts (`use-cline-chat-panel-controller.ts`, `use-cline-chat-session.test.tsx`) resolved keeping **both** sides — transcript loading (`isLoadingHistory`/`isLoadingTranscript`) *and* the draft/union changes, plus both test files. Scratch worktree removed.
  3. Worktree-preparing indicator — `a182b079a3b453f13a796f6550456709f7a6b69e`, pushed as fast-forward `43dd700c..a182b079` (12 files; pre-commit biome, `tsc`, `test:fast` 995 tests).
- Task worktree is **detached at `95e7f542`** (never moved onto a branch; no destructive commands run). Don't act on it further without a user request.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` needs the user's reconcile.** Clean but diverged: **42 local commits ahead, 2 behind `origin/rkc-custom`**; HEAD `cc8f3d96`; `git merge --ff-only` refused and wrote nothing. Fix is theirs: `git pull --rebase` (or the top bar's `⇅`), then root `npm run build` (not `web:build` — the linked CLI serves `dist/web-ui`) and a browser reload.
- **Other outstanding items:** `npm install` in that checkout (lockfiles changed). Use `npm install`, **not `npm ci`** — the merged lockfile came from the upstream branch's tree. Offered, unconfirmed: bump the `js-yaml` override floor (was `>=4.3.1 <5`).

## Shipped: transcript loading state (`3d531b3f`)
- **Root cause:** opening a task (or restoring from Done) mounts the Cline chat panel → `onLoadMessages` → `runtime.getTaskChatMessages` hydrates persisted SDK history. Slow on long tasks; the transcript body rendered nothing, so the pane looked frozen. The only prior spinner was `ClineThinkingIndicator` ("Thinking..."), rendered only when `summary.state === "running"`. `useClineChatSession` already tracked an internal `isLoading` but folded it into `isSending`, so it only disabled the send button.
- `web-ui/src/hooks/use-cline-chat-session.ts` — internal `isLoading` lazy-initialised from `Boolean(onLoadMessages)`, exposed as `isLoadingHistory`. `isSending: isSending || isLoading` unchanged, so `canSend` still blocks sending mid-load.
- `web-ui/src/hooks/use-stable-loading.ts` *(new)* — anti-flicker hook: indicator appears only if loading outlasts **150 ms** and, once shown, stays at least **300 ms**. Fast loads show nothing. User chose delayed-show over immediate; values are tunable defaults in that file.
- `use-cline-chat-panel-controller.ts` — exposes `isLoadingTranscript = useStableLoading(isLoadingHistory && messages.length === 0)`; covers only an *empty* transcript and never hides an early streamed message (late-merge path).
- `web-ui/src/components/detail-panels/cline-transcript-loading.tsx` *(new)* — spinner + `Loading transcript…` header with muted subline (`Fetching this task's conversation history`); `role="status"`, `aria-live="polite"`.
- `cline-chat-message-list.tsx` — new `loading?: boolean`; renders the placeholder in place of the scroller in **both** `VirtualizedMessageList` and `ScrollableMessageList` branches when `loading && messages.length === 0`.
- `cline-agent-chat-panel.tsx` — passes `loading={isLoadingTranscript}` and suppresses the "Thinking..." footer while loading (no double spinner); credit-limit notice kept.
- Both hosting surfaces (task detail view, home sidebar chat) get it automatically — they share panel/controller. First-open and restore-from-Done both covered.
- Docs: `AGENTS.md` and chat data-flow invariants in `STRUCTURE.md` (~lines 843–861).

## Shipped: chat draft durability + transcript resilience + connection grace (`6ab968aa`)
Root cause of both user symptoms: **in-memory state destroyed by a hard unmount**, plus a reconnect wiping the live chat buffer. `App.tsx` returned `<RuntimeDisconnectedFallback/>` the instant `isRuntimeDisconnected` flipped (a single socket close sets it in `runtime-state-stream-reducer.ts`), unmounting board, detail view and composer.
- **Fix A — draft persistence.** `web-ui/src/storage/composer-draft-store.ts` on the existing `local-storage-store.ts` helpers; new `LocalStorageKey.ComposerDrafts`. Per-task scope `${workspaceId}:${taskId}`, restored on mount/task-switch, debounced writes, flushed on unmount, cleared only on a successful send. Also fixes a latent bug: the draft bled from one card into the next (panel isn't keyed by `taskId`; the controller never reset `draft` on task change). Text only.
- **Fix B — transcript resilience.** `web-ui/src/runtime/use-runtime-state-stream.ts` resets the chat message store only on a real `currentProjectId` change, not a same-workspace reconnect `snapshot`. `use-cline-chat-session.ts`'s post-send fallback **unions** loaded history with the local list (`mergeTaskChatMessages`) instead of replacing it, so an optimistic/just-sent bubble can't be dropped. Keep the `[taskId] → []` reset and the explicit `/clear` reset.
- **Fix C — connection grace.** `web-ui/src/hooks/use-connection-grace.ts` (delayed-show, same pattern as `use-stable-loading`) + `web-ui/src/components/reconnecting-banner.tsx`. A brief outage keeps the whole workspace mounted under a non-blocking "Reconnecting…" pill; only a sustained (~2.5 s) outage swaps in `<RuntimeDisconnectedFallback />`. The draft flushes on that unmount and restores on reconnect.
- Docs updated: `STRUCTURE.md` (chat-streaming invariants), `AGENTS.md` (why not to map `isRuntimeDisconnected` straight to an early return), `TODO.md` (shipped), `IMPLEMENT.md` reset to idle.
- Validation: `npm --prefix web-ui run typecheck` clean; `npm --prefix web-ui run test` **672 passed / 95 files**; biome clean on touched files. New tests: `composer-draft-store.test.ts`, `use-connection-grace.test.tsx`, controller restore/isolation/clear-on-send, chat-session union.
- **Deferred deliberately:** attached-image draft persistence (base64 blobs, much bigger job), and a durable client-side "pending outgoing" message for a turn aborted before it reached the persisted SDK session after a runtime *process* restart.

## Shipped: "Preparing worktree…" card indicator (`a182b079`)
- **One client-side pending map covers every "a session is being opened" wait.** In `web-ui/src/hooks/use-board-interactions.ts`: `pendingTaskSessionById` (ref + state; renamed from `resumeSessionLoadingById`) plus a shared `setTaskSessionPending(taskId, isPending)` next to `setTaskMoveToTrashLoading`.
- Wrapped around three waits, each with a re-entrancy guard and `finally` clear (failure must not leave a permanent spinner): `resumeTaskFromTrash` (Done→Review via `RotateCcw` and via drag), `kickoffTaskInProgress` (Backlog→In Progress), `handleResumeTaskSession` (resume after restart).
- **Card surface:** `web-ui/src/components/board-card.tsx` takes `isPreparingWorktree?: boolean`, renders `<Spinner size={12} />` first in `renderStatusMarker()` (a Review card spins — a restored card keeps its old `interrupted` summary and never gets `running`), sets the activity line to `Preparing worktree…`, and disables Done / Commit + Push / Open PR.
- **Never fake `sessionSummary.state`.** The flag is purely client-side; "spinner means an agent is running for this card" still holds everywhere else. Keep it a primitive prop so `BoardCard`'s `memo` (`AGENTS.md`) keeps working.
- Threaded to both card mounts (home board stays mounted behind the detail view): `App.tsx` → `KanbanBoard` → `BoardColumn` → `BoardCard`, and `CardDetailView` → `ColumnContextPanel`. The detail action row's Resume Session button spins via the same map.
- Left alone on purpose: drag still works on a card mid-restore; the label is one generic string — per-phase progress would need `ensureTaskWorktreeIfDoesntExist` to stream progress (logged in `TODO.md`).

## Replayed noise — do not re-derive or re-litigate
- **This batch is again 100% replay (~23 consecutive batches now; the counter has stopped being informative).** Two canned assistant reports alternate, verbatim, many times each, with no user message:
  1. The transcript-loading "Done — implemented, typechecked, tested, and linted … Want me to commit and push this to `rkc-custom`?" report.
  2. The "Committed and pushed. ✅ — Commit `3d531b3f` … `ff6057ee..3d531b3f`" confirmation.
  No action, no re-verification, no re-report.
- Report (1) is **stale on every count:** that work is committed and pushed as **`3d531b3f`**; "I have not committed" is false; its numbers ("668 / 94, was 662/93, +6") are pre-cherry-pick and superseded by **672 / 95**; its "use `npm run web:build`" advice is wrong for the linked-CLI dogfood app — use root `npm run build`. (Worktree dev server: `npm run web:dev` is still fine for local preview.)
- Report (2) is accurate but superseded on scope: `3d531b3f` is no longer the tip — `6ab968aa` and `a182b079` follow it. Its "Kanban will fast-forward your local checkout" note referred to `ff6057ee..3d531b3f`; the local checkout is now 2 behind and needs the user's own rebase.
- Other already-shipped work that keeps replaying: the **landing summary** (draft durability / reconnect-grace / FIX A–C) — shipped as `6ab968aa`; the **worktree-preparing indicator** — shipped as `a182b079`. Do not re-plan or re-implement any of them.
- The "Want me to commit and push?" question was already answered by the shipped commits — do not treat it as a live ask.
