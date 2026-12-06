# Kanban project memory

## Working with the user
- **Plan first on feature work:** inspect the codebase, present a concrete plan naming exact files/line refs/invariants, then stop for explicit approval before any write tool or file edit. The user says when to implement.
- **Send a plan once, then wait.** A repeated identical plan adds nothing; silence is not approval. If a batch contains only replays of an already-delivered plan or report, do not re-derive, re-plan, re-report, or touch files — stay quiet and keep memory current.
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
- Harness appends `GIT_STATUS:` / `KANBAN_STATUS:` to some turns — boilerplate reporting, not new work. Never report `committed`/`pushed` for a turn that only planned, investigated, or implemented locally.

## Session state — READ THIS FIRST
- **One plan awaiting approval: chat draft + transcript durability (Fixes A/B/C).** Delivered once, replayed verbatim many times since (~17+ copies), **no user reply ever, no files changed**. Do not re-send; wait for the user's answers to its 4 numbered questions (scope A-only vs A+B+C; text-only draft vs images; "Reconnecting…" grace overlay OK?; leave the aborted-turn/runtime-restart gap as a documented follow-up or build client-side pending-message persistence now).
- **Still uncommitted in the worktree: the transcript-loading change** (implemented, typechecked, tested, linted). Commit/push go-ahead requested and still not given; ask again only when the user speaks. Latest batch added another replay of its "Done — implemented … want me to commit and push?" report.
- Shipped earlier: the worktree-preparing indicator — commit `a182b079a3b453f13a796f6550456709f7a6b69e` (`[FEAT] show a card preparing its worktree while restore, start or resume runs`, 12 files), pushed to `origin/rkc-custom` as fast-forward `43dd700c..a182b079`. Pre-commit hook passed (biome, `tsc`, `test:fast` 995 tests).
- **Local `rkc-custom` checkout needs the user's reconcile.** `/Users/rob/dev/projects/kanban` is clean but diverged: 4 local `chore(memory)` commits ahead (`a42d162e`, `5bd4dc67`, `03fd8ede`, `e2b0a14c`), 1 behind (`a182b079`). HEAD still `a42d162e`; `merge --ff-only` refused and wrote nothing. Fix is theirs: `git pull --rebase` (or the top bar's `⇅`), then root `npm run build` (not `web:build` — the linked CLI serves `dist/web-ui`) and a browser reload. It will also need the transcript commit once that is pushed.
- **Other outstanding items:** `npm install` in `/Users/rob/dev/projects/kanban` (lockfiles changed twice; `node_modules` symlinked from that checkout, outside this task). Use `npm install`, **not `npm ci`** — the merged lockfile came from the upstream branch's tree. Typecheck/fast tests currently pass. Offered, unconfirmed: bump the `js-yaml` override floor (was `>=4.3.1 <5`).

## Implemented (uncommitted): transcript loading state
- **Root cause:** opening a task (or restoring from Done) mounts the Cline chat panel → `onLoadMessages` → `runtime.getTaskChatMessages` hydrates persisted SDK history. Slow on long tasks; the transcript body rendered nothing, so the pane looked frozen. The "spinner seen before" is `ClineThinkingIndicator` ("Thinking..."), which only renders when `summary.state === "running"`. `useClineChatSession` already tracked an internal `isLoading` but folded it into `isSending`, so it only disabled the composer send button.
- **`web-ui/src/hooks/use-cline-chat-session.ts`** — internal `isLoading` lazy-initialised from `Boolean(onLoadMessages)` and exposed as `isLoadingHistory` (added to `UseClineChatSessionResult`). `isSending: isSending || isLoading` left unchanged, so `canSend` still blocks sending mid-load.
- **`web-ui/src/hooks/use-stable-loading.ts`** *(new)* — anti-flicker hook: indicator appears only if loading outlasts **150 ms** and, once shown, stays at least **300 ms**. Fast loads show nothing. Defaults live here and are easy to tune; the user chose delayed-show over immediate.
- **`web-ui/src/hooks/use-cline-chat-panel-controller.ts`** — exposes `isLoadingTranscript = useStableLoading(isLoadingHistory && messages.length === 0)`. Intentionally covers only an *empty* transcript and never hides an early streamed message (the late-merge path).
- **`web-ui/src/components/detail-panels/cline-transcript-loading.tsx`** *(new)* — two-line placeholder: spinner + primary header `Loading transcript…` and muted subline `Fetching this task's conversation history`. `role="status"`, `aria-live="polite"`.
- **`web-ui/src/components/detail-panels/cline-chat-message-list.tsx`** — new `loading?: boolean`; renders the placeholder in place of the scroller in **both** `VirtualizedMessageList` and `ScrollableMessageList` branches when `loading && messages.length === 0`. No change when false/undefined.
- **`web-ui/src/components/detail-panels/cline-agent-chat-panel.tsx`** — passes `loading={isLoadingTranscript}` and suppresses the "Thinking..." footer while loading (no double spinner); credit-limit notice kept.
- Both hosting surfaces (task detail view, home sidebar chat) get it automatically — they share the panel/controller. First-open and restore-from-Done both covered.
- Docs updated: `AGENTS.md` and the chat data-flow invariants in `STRUCTURE.md` (~lines 843–861). `IMPLEMENT.md` reset to idle; `TODO.md` marks it shipped.
- Validation: `npm --prefix web-ui run typecheck` clean; full web suite **668 tests / 94 files** (was 662/93, +6); biome clean on touched files. New tests: `use-stable-loading` timing (no flash on fast load, shows after delay, min-visible), panel two-line loader, message-list placeholder, `isLoadingHistory` on the session hook.

## Awaiting approval: chat draft + transcript durability (investigated only)
Root causes traced (line refs from this investigation; re-verify before editing):
- **Symptom 1 — unsent draft lost after sleep.** `App.tsx:834` returns `<RuntimeDisconnectedFallback />` whenever `isRuntimeDisconnected`, hard-unmounting the whole workspace. `runtime-state-stream-reducer.ts:205-211` flips that on the *first* `socket.onclose`; reconnect backs off 500 ms→5 s. The draft lives only in React state (`use-cline-chat-panel-controller.ts:62`), cleared only on successful send, never persisted — so any unmount (fallback, tab discard, reload) loses it. Also: the panel isn't keyed by `taskId`, so drafts **bleed across cards**.
- **Symptom 2 — abort before the model answers drops the sent bubble.** `use-cline-chat-session.ts:153-156` *replaces* messages from server history after send when the server returned no chat message. `use-runtime-state-stream.ts:113` calls `resetChatMessageStore()` on **every** reconnect `snapshot`. A canceled turn's user message is only pushed to the runtime's in-memory entry (`cline-task-session-service.ts:784-786`), while the authoritative transcript is the persisted SDK session (`cline-message-repository.ts:126-145`) — often with no trailing user turn. So the optimistic bubble vanishes on rebuild.
- Proposed shape:
  - **A** — new `web-ui/src/storage/composer-draft-store.ts` on the existing `local-storage-store.ts` helpers + a `LocalStorageKey.ComposerDraft` key, `draftKey = ${workspaceId ?? "global"}:${taskId}` threaded from `ClineAgentChatPanel`; debounced writes, restore on task switch, clear on success / keep on failure. Text only (images are base64 — flagged follow-up).
  - **B** — `use-runtime-state-stream.ts` resets the chat buffer only on a real `currentProjectId` change; `use-cline-chat-session.ts` send fallback unions (`mergeTaskChatMessages`) instead of replacing. Keep the `[taskId] → []` reset and the explicit `/clear` reset.
  - **C** — `use-connection-grace` delayed-obstruction hook so short blips show a "Reconnecting…" overlay over the last snapshot instead of the full-screen fallback.
- Tests planned at the seams: draft store, controller restore/isolation/clear, session union fallback, buffer-survives-reconnect, connection grace.
- Known residual gap to document rather than build unless asked: after a runtime-process restart, a turn aborted before it reached the persisted SDK session exists in no durable source.

## Shipped feature: "Preparing worktree…" card indicator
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
- **This batch:** the draft/transcript durability plan arrived ~5 more verbatim copies (running total ~17+ since first delivery); the transcript-loading "Done — implemented … want me to commit and push?" report 1 more. **No user message in the batch.** Both match reality: plan unapproved/untouched, transcript change uncommitted. Do not resend either.
- The transcript-loading report has replayed across many batches (over ~200 copies). Any appearance is stale repetition, not new work.
- **Minor inaccuracy inside that replayed report:** it suggests `npm run web:build` + reload. The linked CLI in `/Users/rob/dev/projects/kanban` serves `dist/web-ui`, so the correct command there is root `npm run build`; `web:dev` is the option for this worktree. Use the memory version, not the replay's.
- The transcript-loading plan replayed hundreds of times before approval (same 3 behaviour questions each time). It is **implemented**, so any further copy is stale.
- Other replayed verbatim noise: (a) the "Implemented and verified, nothing committed" report for the worktree indicator — **stale, that one is committed/pushed**; (b) the "Commit and push done / local checkout skipped / `git pull --rebase` follow-up" report — matches reality; (c) the restore-feedback plan — superseded by the shipped implementation; (d) the earlier "Done — merged and pushed / 7 floors / 0 conflicts" report, the post-worktree-merge "17 conflicts / validation" report, and the upstream branch survey. Oldest replays (restart plan, "restart moves cards to Done", Option A vs B) are pre-ship history with stale line refs.

## Architecture notes / gotchas
- **Restore is slow by design, not blocked:** restoring a Done card rebuilds the worktree in `ensureTaskWorktreeIfDoesntExist` (`src/workspace/task-worktree.ts:434`) — staging dir + rename swap, `git worktree add`, patch/HEAD replay, ignored-path mirror (`node_modules` symlinks), linked-checkout restore, `git worktree repair` + readiness probe — then boots the agent session in `startTaskSession(task, { resumeFromTrash: true })`. Restore stays optimistic-move-then-revert; only feedback was added.
- Runtime work is async `runGit`; only `detectGitRepositoryInfo`/`resolveWorkspacePath` use cached `spawnSync` — slowness is not an event-loop stall.
- Chat transcript hydration (`getTaskChatMessages`) is a separate, also-slow seam; loading affordances must not fake `sessionSummary.state`.
- **Disconnect handling is coarse:** any socket close hard-unmounts the app tree, so all client-only state (composer draft, optimistic bubbles) dies with it. Assume anything held only in React state is lost on sleep/Wi-Fi hand-off/reconnect.
- `IMPLEMENT.md` holds GOAL/ANALYSIS/IMPLEMENTATION during a task and is cleared to idle at completion; shipped items go in `TODO.md`; `STRUCTURE.md` only changes when files are added (or invariants genuinely change).
- Dogfood/visual checks: this worktree has no `web-ui/dist`, so use `npm run web:dev` (vite on 4173, proxied to `KANBAN_RUNTIME_PORT`, default 3484). The linked CLI needs root `npm run build`. A `web-ui/src` change is invisible until the built bundle is rebuilt or web:dev is used.

## Commands & verification
- `npm --prefix web-ui run typecheck`; root `npm run typecheck`.
- `npm --prefix web-ui run test` (last full run: 668 passed / 94 files); `npm run test:fast` (995 passed / 100 files).
- `npm run lint` and `npx @biomejs/biome check .` (615 files clean).
- Targeted test files first when iterating: `board-card.test.tsx`, `use-board-interactions.test.tsx`; for chat/transcript work: `cline-agent-chat-panel.test.tsx`, `use-cline-chat-session.test.tsx`, `cline-chat-message-list.test.tsx`, `use-cline-chat-panel-controller.test.tsx`, `use-stable-loading.test.tsx`.
