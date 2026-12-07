# Kanban project memory

## Working with the user
- **Plan first:** inspect code, present a concrete plan with exact files/lines/invariants, then stop for explicit approval before any write/edit. User says when to implement.
- **Send a plan once, then wait.** Silence is not approval. If a batch only replays an already-delivered plan/report, do not re-derive, re-plan, re-report, or touch files — just keep memory current. (The memory-commit-hygiene plan has now been replayed many times with no answers: stay silent on it.)
- Expect design input beyond the literal ask: sketch what else belongs, converge, but do not implement extras unasked.
- End plans with behaviour changes needing explicit yes/no, plus numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. User answers arrive as short directives — once spoken, implement rather than re-plan.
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
- Earlier work shipped to `origin/rkc-custom`:
  1. Cline chat **transcript-loading state** → `3d531b3f` (14 files, +328/−37; pre-commit biome + `tsc` + 995 fast tests).
  2. **Chat draft durability + transcript resilience + connection grace** → worktree `95e7f542`, pushed as `6ab968aa` via cherry-pick from scratch checkout (direct push rejected non-fast-forward; two conflicts resolved keeping both sides). Scratch worktree removed.
  3. **“Preparing worktree…” card indicator** → `a182b079` (FF `43dd700c..a182b079`, 12 files).
  4. **Reopen a task's session instead of failing a restored send** → `fed246c0`.

## Pending plan — memory commit hygiene (awaiting answers, nothing implemented)
Plan delivered (and replayed verbatim several times); **no files changed, no approval yet.** Don't re-derive or re-send; if a batch only replays it, stay silent. Re-verify line refs before acting.
- **Problem:** memory consolidation scheduler auto-commits `chore(memory): update project memory` up to once per project per 5 minutes, producing “10 commits in a row over an hour” that muddle history.
- **Proposed change 1:** `PROJECT_MEMORY_COMMIT_MESSAGE` in `src/memory/project-memory-commit.ts:25` → an `[UPD] …` message (wording TBD by user; file-local reference, one-line change + test assertion).
- **Proposed change 2 (squash):** in `commitMemoryFile`, when HEAD is exactly a memory commit (detect via `git show --name-only --pretty=format: HEAD` == `{.kanban/memory.md}`, message-agnostic) **and** safe (`@{upstream}` missing ⇒ safe; else `git merge-base --is-ancestor HEAD @{upstream}` must fail; plus `HEAD~1` exists), **amend** with `git commit --amend --no-verify -m MSG -- .kanban/memory.md` (partial amend keeps other staged work staged). Otherwise fall back to today's path-limited `git commit`. Share existing `index.lock` one-shot retry.
- **Keep** `ProjectMemoryCommitResult` / `runtimeProjectMemoryJobResponseSchema` shape unchanged; optional `amended?` toast flag deliberately out unless asked.
- **Files planned:** `src/memory/project-memory-commit.ts`; `test/runtime/memory/project-memory-commit.test.ts` (real-git tests: `[UPD]` message, second pass amends, work commit on top forces new commit, pushed commit not amended, unrelated staged work survives); docs `AGENTS.md` (~:105), `STRUCTURE.md` (~395-398), `docs/architecture.md` (~:421), `TODO.md` shipped entry.
- **Open questions:** 1) exact wording after `[UPD]`; 2) keep “don't amend a pushed memory commit” guard (recommended) vs amend unconditionally; 3) leave 5-minute cadence or make interval configurable; 4) keep result shape (recommended) vs add `amended` flag.
- Validation once approved: `npm run typecheck`, memory suites (`project-memory-commit`, `project-memory-consolidation`, `memory-api`), `npm run test:fast`.

## Memory subsystem facts
- Single production entry: `src/server/runtime-server.ts:150` calls `startMemoryConsolidationScheduler({ listWorkspaces })` with **no `intervalMs`**, so `DEFAULT_INTERVAL_MS = 5 * 60 * 1000` in `src/memory/project-memory-scheduler.ts:27` (an `unref`'d `setInterval`, `:85`). Every tick iterates workspaces with a path → `consolidateProjectMemory` (`:71`). `intervalMs` is injectable **only in tests**; no config knob.
- A commit happens only when: consolidation enabled, new archived turn history past per-task watermark (`readArchiveEntriesSince`), LLM returns non-empty content, and rewritten `memory.md` differs from committed (`project-memory-commit.ts:92-95` else `no_memory_changes`). Idle ticks never commit.
- Dialog **“Consolidate now” / “Compact now”** also go through commit path (`src/trpc/memory-api.ts:151-158`).

## Shipping/rebuild mechanics
- Globally linked `kanban` loads compiled `dist/*.js` once at startup. Server/runtime changes (`src/cline-sdk/…`, `src/trpc/…`) need code in `dist/` **and** process restart. Editing `dist/` under a live process does nothing.
- Root **`npm run build`** runs `web:build` + `node scripts/build.mjs` + copies `dist/web-ui` — the dogfood path. `npm run web:build` alone is **not** enough.
- `npm run dev` = `tsx watch src/cli.ts` (TS sources), but spins up a **second runtime sharing `~/.cline/kanban`** with the live one; AGENTS warns of conflict. Prefer commit → push → update main checkout → `npm run build` → restart.
- Server-only fixes need no extra UI rebuild beyond bundled web assets in the same build. `npm run web:dev` (vite 4173 proxied to runtime) is fine for local preview.

## Shipped: reopen a task's session instead of failing a restored send (`fed246c0`)
Symptom: in a task with no live Cline session (most visibly after “resurrect from Done”), composer send failed with `Cline SDK send failed: No previous Cline session config is available…`, while transcript rendered.
- **Root cause:** `sendTaskSessionInput` (`src/cline-sdk/cline-task-session-service.ts`) returned `null` (“caller must recover”) only for **home** sessions. Normal tasks fell through with truthy `running` summary; background dispatch hit `restartTaskSession` (`src/cline-sdk/cline-session-runtime.ts` ~`:306-309`), which throws when `lastStartRequestByTaskId` has no entry — no `startTaskSession` ran in *this process*. Async `.catch` → `emitTaskFailure(..., "send", ...)` surfaced a system line. Reading history never binds a session nor records start config, hence transcript visible + send broken.
- Old recovery in `runtime.sendTaskChatMessage` (rebind persisted session, retry same send) was a dead end for the same reason.
- **Fix 1 — honest guard for all tasks:** returns `null` for **every** task with no live session and `!canRestartTaskSession`; `canRestartTaskSession` path still restarts.
- **Fix 2 — in-flight start serialization:** per-task `taskStartInFlight` map + `awaitInFlightStart`; reply typed during restore/start binding **awaits it** (bounded by `turnInterruptSettleTimeoutMs`) and sends on the bound session instead of double-starting. Cleared in `finally` and on `dispose`.
- **Fix 3 — cold start in `runtime.sendTaskChatMessage` (`src/trpc/runtime-api.ts`):** when no live session can take input, resolve worktree then `startTaskSession({ cwd: worktree.path, workspacePath, baseRef: resolveTaskBaseRef(), prompt: body.text, images: body.images, resumeFromPersistence: true, …resolveLaunchConfig() })` — same shape for tasks and home sessions. `resumeFromPersistence` hydrates history itself, so transcript survives. Worktree-rebuild warnings still ride back via `noteTaskSessionWarning`.
- **Tests:** two rebind/retry runtime-api tests rewritten to assert cold-start path; service “rebind then resume” test converted to corrected `null` contract; new test that in-flight start is awaited and not double-started.
- **Docs:** `AGENTS.md` invariant, `TODO.md` shipped entry, `IMPLEMENT.md` reset to idle.
- **Validation:** `npm run typecheck` clean; `npx vitest run` on two affected suites **112 passed**; `npm run test:fast` **996 passed** (was 995).

## Shipped: transcript loading state (`3d531b3f`)
- **Root cause:** opening a task / restoring from Done mounts Cline chat panel → `onLoadMessages` → `runtime.getTaskChatMessages` hydrates persisted SDK history. Slow on long tasks; body rendered nothing, pane looked frozen. Only prior spinner was `ClineThinkingIndicator`, shown only when `summary.state === "running"`. `useClineChatSession` already tracked internal `isLoading` but folded it into `isSending`.
- `web-ui/src/hooks/use-cline-chat-session.ts` — internal `isLoading` lazy-initialised from `Boolean(onLoadMessages)`, exposed as `isLoadingHistory`; `isSending: isSending || isLoading` unchanged so `canSend` blocks mid-load.
- `web-ui/src/hooks/use-stable-loading.ts` *(new)* — anti-flicker: show only if loading outlasts **150 ms**, then keep ≥**300 ms**. Tunable there.
- `use-cline-chat-panel-controller.ts` — exposes `isLoadingTranscript = useStableLoading(isLoadingHistory && messages.length === 0)`; covers only empty transcript, never hides an early streamed message.
- `web-ui/src/components/detail-panels/cline-transcript-loading.tsx` *(new)* — spinner + `Loading transcript…`, `role="status"`, `aria-live="polite"`.
- `cline-chat-message-list.tsx` — new `loading?: boolean`; placeholder replaces scroller in **both** `VirtualizedMessageList` and `ScrollableMessageList` when `loading && messages.length === 0`.
- `cline-agent-chat-panel.tsx` — passes `loading={isLoadingTranscript}` and suppresses “Thinking...” footer while loading (no double spinner); credit-limit notice kept.
- Both hosting surfaces (task detail view, home sidebar chat) get it automatically — shared panel/controller.
- Docs: `AGENTS.md`, chat data-flow invariants in `STRUCTURE.md` (~lines 843–861).

## Shipped: chat draft durability + transcript resilience + connection grace (`6ab968aa`)
Root cause: **in-memory state destroyed by hard unmount**, plus reconnect wiping the live chat buffer. `App.tsx` returned `<RuntimeDisconnectedFallback/>` the instant `isRuntimeDisconnected` flipped (a single socket close sets it in `runtime-state-stream-reducer.ts`), unmounting board, detail view, composer.
- **Fix A — draft persistence.** `web-ui/src/storage/composer-draft-store.ts` on existing `local-storage-store.ts` helpers; new `LocalStorageKey.ComposerDrafts`. Per-task scope `${workspaceId}:${taskId}`, restored on mount/task-switch, debounced writes, flushed on unmount, cleared only on successful send. Also fixes latent bug: draft bled card-to-card (panel isn't keyed by `taskId`; controller never reset `draft` on task change). Text only.
- **Fix B — transcript resilience.** `web-ui/src/runtime/use-runtime-state-stream.ts` resets chat message store only on real `currentProjectId` change, not same-workspace reconnect `snapshot`. `use-cline-chat-session.ts` post-send fallback **unions** loaded history with local list (`mergeTaskChatMessages`) instead of replacing. Keep `[taskId] → []` reset and explicit `/clear` reset.
- **Fix C — connection grace.** `web-ui/src/hooks/use-connection-grace.ts` (delayed-show, same pattern as `use-stable-loading`) + `web-ui/src/components/reconnecting-banner.tsx`. Brief outage keeps workspace mounted under a non-blocking “Reconnecting…” pill; only sustained (~2.5 s) outage swaps in `<RuntimeDisconnectedFallback />`. Draft flushes on that unmount and restores on reconnect.
- Validation then: `web-ui` typecheck clean; `npm --prefix web-ui run test` **672 passed / 95 files**; biome clean.
- **Deferred deliberately:** attached-image draft persistence (base64 blobs, much bigger job), and a durable client-side “pending outgoing” message for a turn aborted before reaching the persisted SDK session after a runtime *process* restart.

## Shipped: “Preparing worktree…” card indicator (`a182b079`)
- **One client-side pending map covers every “session is being opened” wait.** In `web-ui/src/hooks/use-board-interactions.ts`: `pendingTaskSessionById` (ref + state; renamed from `resumeSessionLoadingById`) plus shared `setTaskSessionPending(taskId, isPending)` next to `setTaskMoveToTrashLoading`.
- Wrapped around three waits, each re-entrancy guarded with a `finally` clear (a failure must not leave a permanent spinner): `resumeTaskFromTrash` (Done→Review via `RotateCcw` and drag), `kickoffTaskInProgress` (Backlog→In Progress), `handleResumeTaskSession`.
- **Card surface:** `web-ui/src/components/board-card.tsx` takes `isPreparingWorktree?: boolean`, renders `<Spinner size={12} />` first in `renderStatusMarker()` (a restored Review card keeps the old `interrupted` summary and never gets `running`), sets activity line to `Preparing worktree…`, disables Done / Commit + Push / Open PR.
- **Never fake `sessionSummary.state`.** Flag is purely client-side; “spinner means an agent is running for this card” still holds elsewhere. Keep the primitive prop so `BoardCard`'s `memo` (`AGENTS.md`) keeps working.
- Threaded to both card mounts (home board stays mounted behind detail view): `App.tsx` → `KanbanBoard` → `BoardColumn` → `BoardCard`, and `CardDetailView` → `ColumnContextPanel`. Detail action row Resume Session button spins via the same map.
- Left alone on purpose: drag still works on a card mid-restore; label is one generic string — per-phase progress would need `ensureTaskWorktreeIfDoesntExist` to stream progress (logged in `TODO.md`).

## Invariants
- A task with **no live Cline session must be reopened, never failed**: `sendTaskSessionInput` returns `null` when there is no live session and the task cannot be restarted; `runtime.sendTaskChatMessage` then cold-starts a session with `resumeFromPersistence: true` rather than surfacing a send failure.
