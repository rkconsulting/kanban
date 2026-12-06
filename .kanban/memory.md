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
- Ask before running validation suites (biome/typecheck/tests) — though for the last change the user's plan answers already authorised typecheck + the two suites + `test:fast`.

## Session state — READ THIS FIRST
- **Nothing is uncommitted here.** The "reopen a task's Cline session instead of failing a restored send" fix was approved, implemented, validated, committed and pushed as **`fed246c07052133f8e804816c5d9711bfc6516ec`** — a **direct fast-forward** `6ab968aa..fed246c0` on `origin/rkc-custom` (no cherry-pick needed). Commit message: `[FEAT] reopen a task's Cline session instead of failing a restored send`. The task worktree stayed detached at `95e7f542` with the commit on top; nothing force-pushed, no destructive commands.
- **Local `rkc-custom` checkout in `/Users/rob/dev/projects/kanban` still needs the user's reconcile.** Clean but diverged: **~5 commits ahead, 1 behind `origin/rkc-custom`** (measured right after this push). `git merge --ff-only origin/rkc-custom` correctly refused and changed nothing. Fix is theirs: `git pull --rebase` (or the top bar's `⇅`), then root `npm run build`, then restart `kanban`. This fix is server/runtime code, so it is only live after that.
- **Other outstanding items:** `npm install` in that checkout (lockfiles changed; use `npm install`, **not `npm ci`** — the merged lockfile came from the upstream branch's tree). Offered, unconfirmed: bump the `js-yaml` override floor (was `>=4.3.1 <5`).
- Earlier work all shipped to `origin/rkc-custom`:
  1. Cline chat **transcript-loading state** → `3d531b3f` (14 files, +328/−37; pre-commit biome + `tsc` + 995 fast tests).
  2. **chat draft durability + transcript resilience + connection grace** → worktree `95e7f542`, pushed as **`6ab968aa`** via cherry-pick from a scratch checkout (direct push was rejected as non-fast-forward; two conflicts resolved keeping both sides). Scratch worktree removed.
  3. **"Preparing worktree…" card indicator** → `a182b079` (FF `43dd700c..a182b079`, 12 files).
  4. **Reopen a task's session instead of failing a restored send** → `fed246c0` (see below).

## Shipping/rebuild mechanics (learned the hard way)
- The globally linked `kanban` executable loads **compiled `dist/*.js` once at startup**. Server/runtime changes (`src/cline-sdk/…`, `src/trpc/…`) need: code in `dist/` **and** a process restart. Editing `dist/` under a live process does nothing.
- Root **`npm run build`** runs `web:build` + `node scripts/build.mjs` + copies `dist/web-ui` — this is the dogfood path. `npm run web:build` alone is **not** enough.
- `npm run dev` = `tsx watch src/cli.ts` (runs TS sources) — convenient but spins up a **second runtime sharing `~/.cline/kanban`** with the live one, which AGENTS warns can conflict. Prefer commit → push → update main checkout → `npm run build` → restart.
- Server-side-only fixes need no UI rebuild beyond the bundled web assets in the same build.

## Shipped: reopen a task's session instead of failing a restored send (`fed246c0`)
Symptom: in a task with no live Cline session (most visibly just after "resurrect from Done"), a composer send failed with `Cline SDK send failed: No previous Cline session config is available…`, while the transcript still rendered.
- **Root cause:** `sendTaskSessionInput` (`src/cline-sdk/cline-task-session-service.ts`) returned `null` (the "caller must recover" signal) only for **home** sessions. Normal tasks fell through with a truthy `running` summary, and the background dispatch hit `restartTaskSession` (`src/cline-sdk/cline-session-runtime.ts` ~`:306-309`), which throws when `lastStartRequestByTaskId` has no entry — i.e. no `startTaskSession` ran in *this process*. The async `.catch` → `emitTaskFailure(..., "send", ...)` surfaced the system line. Reading history never binds a session nor records a start config, hence transcript visible + send broken.
- The old recovery in `runtime.sendTaskChatMessage` (rebind persisted session, then retry the same send) was a dead end for the same reason.
- **Fix 1 — honest guard for all tasks:** returns `null` for **every** task with no live session and `!canRestartTaskSession`; the `canRestartTaskSession` path still restarts as before.
- **Fix 2 — in-flight start serialization:** per-task `taskStartInFlight` map + `awaitInFlightStart`; a reply typed while a restore/start is binding **awaits it** (bounded by `turnInterruptSettleTimeoutMs`) and sends on the now-bound session instead of double-starting. Cleared in `finally` and on `dispose`.
- **Fix 3 — cold start in `runtime.sendTaskChatMessage` (`src/trpc/runtime-api.ts`):** when no live session can take the input, resolve the worktree then `startTaskSession({ cwd: worktree.path, workspacePath, baseRef: resolveTaskBaseRef(), prompt: body.text, images: body.images, resumeFromPersistence: true, …resolveLaunchConfig() })` — same shape for tasks and home sessions. `resumeFromPersistence` hydrates history itself, so the transcript survives. Worktree-rebuild warnings still ride back via `noteTaskSessionWarning`.
- **Tests:** the two rebind/retry runtime-api tests rewritten to assert the cold-start path; the service "rebind then resume" test converted to the corrected `null` contract; new test that an in-flight start is awaited and not double-started.
- **Docs updated:** `AGENTS.md` invariant, `TODO.md` shipped entry, `IMPLEMENT.md` reset to idle.
- **Validation:** `npm run typecheck` clean; `npx vitest run` on the two affected suites **112 passed**; `npm run test:fast` **996 passed** (was 995).

## Shipped: transcript loading state (`3d531b3f`)
- **Root cause:** opening a task (or restoring from Done) mounts the Cline chat panel → `onLoadMessages` → `runtime.getTaskChatMessages` hydrates persisted SDK history. Slow on long tasks; the body rendered nothing, so the pane looked frozen. The only prior spinner was `ClineThinkingIndicator` ("Thinking..."), shown only when `summary.state === "running"`. `useClineChatSession` already tracked an internal `isLoading` but folded it into `isSending`.
- `web-ui/src/hooks/use-cline-chat-session.ts` — internal `isLoading` lazy-initialised from `Boolean(onLoadMessages)`, exposed as `isLoadingHistory`; `isSending: isSending || isLoading` unchanged so `canSend` still blocks mid-load.
- `web-ui/src/hooks/use-stable-loading.ts` *(new)* — anti-flicker: show only if loading outlasts **150 ms**, then keep ≥**300 ms**. Values tunable there.
- `use-cline-chat-panel-controller.ts` — exposes `isLoadingTranscript = useStableLoading(isLoadingHistory && messages.length === 0)`; covers only an *empty* transcript, never hiding an early streamed message.
- `web-ui/src/components/detail-panels/cline-transcript-loading.tsx` *(new)* — spinner + `Loading transcript…`, `role="status"`, `aria-live="polite"`.
- `cline-chat-message-list.tsx` — new `loading?: boolean`; placeholder replaces the scroller in **both** `VirtualizedMessageList` and `ScrollableMessageList` when `loading && messages.length === 0`.
- `cline-agent-chat-panel.tsx` — passes `loading={isLoadingTranscript}` and suppresses the "Thinking..." footer while loading (no double spinner); credit-limit notice kept.
- Both hosting surfaces (task detail view, home sidebar chat) get it automatically — they share panel/controller.
- Docs: `AGENTS.md`, chat data-flow invariants in `STRUCTURE.md` (~lines 843–861).

## Shipped: chat draft durability + transcript resilience + connection grace (`6ab968aa`)
Root cause of both symptoms: **in-memory state destroyed by a hard unmount**, plus a reconnect wiping the live chat buffer. `App.tsx` returned `<RuntimeDisconnectedFallback/>` the instant `isRuntimeDisconnected` flipped (a single socket close sets it in `runtime-state-stream-reducer.ts`), unmounting board, detail view and composer.
- **Fix A — draft persistence.** `web-ui/src/storage/composer-draft-store.ts` on the existing `local-storage-store.ts` helpers; new `LocalStorageKey.ComposerDrafts`. Per-task scope `${workspaceId}:${taskId}`, restored on mount/task-switch, debounced writes, flushed on unmount, cleared only on a successful send. Also fixes a latent bug: the draft bled card-to-card (panel isn't keyed by `taskId`; the controller never reset `draft` on task change). Text only.
- **Fix B — transcript resilience.** `web-ui/src/runtime/use-runtime-state-stream.ts` resets the chat message store only on a real `currentProjectId` change, not a same-workspace reconnect `snapshot`. `use-cline-chat-session.ts`'s post-send fallback **unions** loaded history with the local list (`mergeTaskChatMessages`) instead of replacing it. Keep the `[taskId] → []` reset and the explicit `/clear` reset.
- **Fix C — connection grace.** `web-ui/src/hooks/use-connection-grace.ts` (delayed-show, same pattern as `use-stable-loading`) + `web-ui/src/components/reconnecting-banner.tsx`. A brief outage keeps the workspace mounted under a non-blocking "Reconnecting…" pill; only a sustained (~2.5 s) outage swaps in `<RuntimeDisconnectedFallback />`. The draft flushes on that unmount and restores on reconnect.
- Validation at the time: `web-ui` typecheck clean; `npm --prefix web-ui run test` **672 passed / 95 files**; biome clean.
- **Deferred deliberately:** attached-image draft persistence (base64 blobs, much bigger job), and a durable client-side "pending outgoing" message for a turn aborted before it reached the persisted SDK session after a runtime *process* restart.

## Shipped: "Preparing worktree…" card indicator (`a182b079`)
- **One client-side pending map covers every "a session is being opened" wait.** In `web-ui/src/hooks/use-board-interactions.ts`: `pendingTaskSessionById` (ref + state; renamed from `resumeSessionLoadingById`) plus a shared `setTaskSessionPending(taskId, isPending)` next to `setTaskMoveToTrashLoading`.
- Wrapped around three waits, each with a re-entrancy guard and `finally` clear (failure must not leave a permanent spinner): `resumeTaskFromTrash` (Done→Review via `RotateCcw` and via drag), `kickoffTaskInProgress` (Backlog→In Progress), `handleResumeTaskSession`.
- **Card surface:** `web-ui/src/components/board-card.tsx` takes `isPreparingWorktree?: boolean`, renders `<Spinner size={12} />` first in `renderStatusMarker()` (a restored Review card keeps its old `interrupted` summary and never gets `running`), sets the activity line to `Preparing worktree…`, and disables Done / Commit + Push / Open PR.
- **Never fake `sessionSummary.state`.** The flag is purely client-side; "spinner means an agent is running for this card" still holds everywhere else. Keep it a primitive prop so `BoardCard`'s `memo` (`AGENTS.md`) keeps working.
- Threaded to both card mounts (home board stays mounted behind the detail view): `App.tsx` → `KanbanBoard` → `BoardColumn` → `BoardCard`, and `CardDetailView` → `ColumnContextPanel`. The detail action row's Resume Session button spins via the same map.
- Left alone on purpose: drag still works on a card mid-restore; the label is one generic string — per-phase progress would need `ensureTaskWorktreeIfDoesntExist` to stream progress (logged in `TODO.md`).

## Invariants worth remembering
- A task with **no live Cline session must be reopened, never failed**: `sendTaskSessionInput` returns `null` when there is no live session and no cached start config, after waiting out an in-flight start (`taskStartInFlight`/`awaitInFlightStart`); `runtime.sendTaskChatMessage` then cold-starts the persisted session in the prepared worktree via `startTaskSession` + `resumeFromPersistence`.
- `restartTaskSession` needs `lastStartRequestByTaskId`, which only an in-process `startTaskSession` sets; reading history never sets it.
- Building: root `npm run build` produces `dist/` (server + `dist/web-ui`) served by the linked CLI; `npm run web:build` alone is not enough for dogfooding. `npm run web:dev` (vite 4173 proxied to the runtime) is fine for local preview. Runtime/server changes need a rebuild **and** runtime restart.

## Replayed noise — do not re-derive or re-litigate
- The **"Done. Everything landed cleanly — `fed246c0` … direct fast-forward `6ab968aa..fed246c0`; local checkout skipped, 5 ahead / 1 behind; reconcile + `npm run build` + restart `kanban`"** report has now been replayed ~10+ more times in this batch alone (identical text, nothing new). Its content is fully captured above; don't repeat it. Its "5 ahead / 1 behind" figures were measured at push time — re-check rather than quoting them.
- The **"Done — the bug is fixed and validated"** summary (send-after-restore fix) has been replayed a great many times. It was accurate when written but is now **superseded**: the work is committed and pushed as **`fed246c0`**. Do not re-plan, re-implement, or re-report it; if asked, just point at the commit.
- The **"yes — and a web rebuild alone won't do it"** answer (server code must land in `dist/` + restart `kanban`; `npm run dev` spins a conflicting second runtime) was replayed ~3×. Captured under "Shipping/rebuild mechanics"; don't re-send.
- Older replay (~24 consecutive batches) of the pre-cherry-pick "Committed and pushed. ✅ `3d531b3f` …" report for the transcript-loading placeholder (~40 copies) — superseded. Its "`npm run web:build` in your main checkout" advice is **wrong** (use root `npm run build`). Its "Kanban will fast-forward your local `rkc-custom`" did not happen — that checkout is still diverged.
- An even older variant said "Done — implemented … Want me to commit and push?" with "I have not committed" and counts "668 / 94, was 662/93, +6" — **all false/superseded**: pushed as `3d531b3f`; web-ui suite count is **672 / 95**, fast suite **996**.
- Also replayed but already shipped: the landing summary (draft durability / reconnect-grace / FIX A–C) → `6ab968aa`; the worktree-preparing indicator → `a182b079`; the long pending plan "no live session → send fails" was approved and is now shipped as `fed246c0`. Do not re-plan or re-implement any of them.
