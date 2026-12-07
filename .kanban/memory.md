# Kanban project memory

## Working with the user
- **Plan first:** inspect code, present a concrete plan with exact files/lines/invariants, then stop for explicit approval before any write/edit. User says when to implement.
- **Send a plan once, then wait.** Silence is not approval. If a batch only replays an already-delivered plan/report, do not re-derive, re-plan, re-report, or touch files — just keep memory current.
- Expect design input beyond the literal ask: sketch what else belongs, converge, but do not implement extras unasked.
- End plans with behaviour changes needing explicit yes/no, plus numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Short directives mean implement, not re-plan.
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

## Pending plan — lock compromise crash (awaiting answers, nothing implemented)
Diagnosed, not written. Plan replayed several times; **no files changed, no approval yet.** Don't re-derive or re-send; stay silent if only replayed.
- **Symptom:** `kanban` process dies outright during a restore-from-Done (seen on project `casabot-manager`). Error: `code: 'ECOMPROMISED'`, `syscall: 'stat'`, `path: <commondir>/kanban-base-branch-sync.lock`.
- **Root cause:** `proper-lockfile`'s default `onCompromised` *throws from a timer callback* → uncaught exception; there is **no** `process.on("uncaughtException")` anywhere in the runtime (verified) → Node exits.
- `src/fs/locked-file-system.ts` `createLockOptions` forwards `onCompromised` only if a caller supplies one; **no caller does** (only that file mentions it). proper-lockfile's update timer (`stale/2` ≈ 5s) `stat`s the lockfile and calls `setLockAsCompromised` on `ENOENT` or `lastUpdate + stale < now`, mutating the error's `code` to `ECOMPROMISED`.
- **Lock path:** `getSyncLock` (`src/workspace/base-branch-sync-git.ts:69`, `BASE_BRANCH_SYNC_LOCKFILE_NAME`), taken inside `syncBaseBranchCheckout` (`base-branch-sync.ts:86`) and `reconcileBaseBranchDivergence` (`base-branch-reconcile.ts:105`) — held across a network `git fetch`.
- **Triggers:** machine sleep / event-loop stall past the 10s `stale` window; or two overlapping syncs where the waiter steals a stale lock (`rmdir`), so the holder's next `stat` → `ENOENT`.
- **Systemic, not just base-branch sync:** every `withLock/withLocks` caller inherits it — workspace index/board writes (`workspace-state.ts`), runtime config (`runtime-config.ts`), global memory & archives (`global-memory-store.ts`, `project-memory-archive.ts`), task-worktree setup (`task-worktree.ts:88`).
- **Related wrinkle:** after a compromise `lock.released = true`, so `release()` rejects `ERELEASED`; the `finally` release loop in `withLocks` (`locked-file-system.ts:110-112`) must swallow it rather than surface a second error.
- **Proposed fix 1 (`locked-file-system.ts`):** add `LockCompromisedError` (path + cause); always install a **non-throwing** default `onCompromised` that records the compromise and calls `reportRuntimeWarning("[kanban] lock compromised on <path>: <msg>")`; `withLocks` wraps each `release()` in try/catch (ignore `ERELEASED`), and after `operation()` resolves rejects with `LockCompromisedError` (operation's own error wins if it threw). Optional per-request `onCompromise?: "reject" | "warn"` (default `"reject"`; atomic file/board/config writes could warn, directory locks guarding multi-step git/worktree mutations stay strict).
- **Proposed fix 2 (`base-branch-sync-git.ts`):** raise `getSyncLock` stale window (e.g. `staleMs: 30_000`) so a slow `git fetch` isn't stolen. proper-lockfile clamps `stale ≥ 2000`, `update ∈ [1000, stale/2]`.
- **No caller changes needed:** `syncBaseBranchCheckout` / `reconcileBaseBranchDivergence` already convert any throw into a `failed` / `reconcile-blocked` `RuntimeBaseBranchSyncResponse`; checkout stays safe (pre-flight git asserts, re-entrant stash ladder).
- **Tests planned:** `test/runtime/locked-file-system.test.ts` — replace the "omits onCompromised when no handler is provided" assertion with one that a default handler *is* installed; add cases for non-throwing default + `LockCompromisedError` rejection, caller handler precedence, `ERELEASED` release swallowed, `"warn"` policy finishing normally. Assert `getSyncLock` returns the raised `staleMs`.
- **Docs planned:** `AGENTS.md` tribal-knowledge bullet (compromise must never throw out of a timer; never map compromise to a crash), `STRUCTURE.md` next to base-branch sync, `TODO.md` shipped entry.
- **Open questions:** 1) semantics — uniform reject, uniform warn, or split (reject directory locks / warn atomic writes)? 2) stale window 30s vs 60s vs leave 10s? 3) add a `process.on("uncaughtException")` log-and-exit net (recommendation: **no**, rely on the targeted fix)?

## Pending plan — memory commit hygiene (awaiting answers, nothing implemented)
Plan delivered (and replayed verbatim many times); **no files changed, no approval yet.** Don't re-derive or re-send. Re-verify line refs before acting.
- **Problem:** memory consolidation scheduler auto-commits `chore(memory): update project memory` up to once per project per 5 minutes, producing “10 commits in a row over an hour”.
- **Proposed change 1:** `PROJECT_MEMORY_COMMIT_MESSAGE` in `src/memory/project-memory-commit.ts:25` → an `[UPD] …` message (wording TBD; file-local reference, one-line change + test assertion).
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
- **Fix A — draft persistence.** `web-ui/src/storage/composer-draft-store.ts` on existing `local-storage-store.ts` he… *(memory truncated; retain remainder if recovered elsewhere).*
- Fix set also covers transcript resilience and connection grace; shipped as `6ab968aa` (details above under ses

[memory truncated]
