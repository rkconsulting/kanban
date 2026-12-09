# Kanban — project memory

## Working agreements & protocols
- **Plan first:** inspect code; give a concrete plan naming exact files/lines/invariants; stop for explicit approval. A short directive = **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Report once, then wait.** Silence ≠ approval; silence = awaiting approval, not a new task. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files, or tally copy counts. If a nudge is needed: one short line only — "Still waiting on approval / go-ahead." Never the body.
- **Never re-emit a delivered plan, report, or completion summary** (including "Implemented and validated…" write-ups). A turn with no new instruction = awaiting approval. Plans live in project memory.
- **Duplicated reports are the biggest noise source.** Copies are pure no-ops — no re-validation, re-edit, re-report, or tally. Assume "same batch" unless content actually differs. Copy counters drift and add no information — don't keep or update them.
- **Known fully distilled payloads — none to repost:**
  - Phantom "Thinking…" completion report.
  - Land/⇅ memory-divergence diagnosis + P1–P10 / B1–B10 / 7-questions plan.
  - Base-ref display completion report; "Locked in — what your seven answers change" plan.
  - Land/memory completion report; land rewrite landed / push-rejected / non-fast-forward reports.
  - Blocked landing for `660ca7be` and its resolution; "Cherry-pick onto the live tip worked" landed report.
  - Dangling-`tool_use` diagnosis + repair plan (original 4-part and 5-part variants; the 5-part version arrived verbatim 7× in one batch and again in later batches — all no-ops).
  - "That message is the missing half of the picture" 5-part follow-up (same batch, 7× verbatim, plus repeats later; no-op).
  - Accent-variant / `Open Feature Branch` button completion report (re-sent; no-op).
- **New plans:** expect design input beyond the literal ask; sketch what else belongs and converge, but don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- **On approval:** update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move the item to Shipped in `TODO.md`.
- **Docs are part of "done":** `AGENTS.md` (conventions), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared. Substantial upstream-limitation findings get a `docs/*.md` note.
- **Small-file rule:** split rather than grow a file past ~hundreds of lines; extract a shared helper rather than copy a block a third time.
- **Mutation-check new tests:** each must fail without its fix; restore files afterwards and verify (diff + grep).
- **UX framing:** never tell the user to do something they cannot do (e.g. "retry the tool call"). The app repairs and resumes; the user only types a message.
- Don't touch the dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- **Uncommitted-by-default for UI tweaks:** "Implemented and validated. Nothing committed — worktree left for your visual check" is an accepted outcome; the user reviews in their checkout.
- Ask before running validation suites unless an approved plan already authorised them.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.

## Validation, build & runtime
- Standard: `npm run typecheck`, `npm run lint`, `npm run test:fast`; also `npx tsc --noEmit`, `npx biome check`.
- **Runtime staleness (bites every time):** the always-on `kanban` process runs *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user's checkout + restarting `kanban`. Land itself was once rejected by this exact staleness.
- **Web-UI changes:** need `npm run web:build` + reload in the user's checkout, or `npm run web:dev` from this worktree against the live runtime on `KANBAN_RUNTIME_PORT`. A task worktree has no `web-ui/dist`. A stale `web-ui/dist` alone needs only `web:build`; server/runtime code needs `npm run build` + a `kanban` restart.

## Architecture, worktree & git
- Kanban is a server + web app; runtime changes are server-side unless explicitly UI-only.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user's main checkout at `/Users/rob/dev/projects/kanban` is separate and read-only to agents.
- In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never commit/push/land without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked. When approved, agents commit in the worktree and stop.
- Hand-run `fetch`/`rebase`/`cherry-pick`/`push` is forbidden unless the user explicitly authorises that specific operation. No force-push, ever.
- **Never move/run git in the user's checkout** (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command.
- **Land from this worktree with `kanban task land`** (`--branch <name>` for a feature branch): commits/squashes, integrates, pushes to base, and fast-forwards the user checkout. `kanban task land --abort` unwinds a paused integration. Active branch here is `rkc-custom` (not `main`); `--branch` reflects that.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don't hand-roll it.
- **`land` can outrun the 30 s command limit** mid-integration and leave a paused rebase (common trigger: `.kanban/memory.md` conflict). Just retry `kanban task land` — it resumes; no hand-run git.
- Kanban's `resolveKanbanFileConflicts` → `mergeProjectMemoryContent` merges `.kanban/memory.md` during integration, and may run more than once if a sibling task lands on `rkc-custom` mid-flight (seen: `36a64c78` → `079f31b6` → …).
- **Paused land on overlapping files** (base moved due to a sibling landing): keep both shipped sections in `IMPLEMENT.md`/`TODO.md` (ours on top), take base's rewritten default-base-ref tests in `card-detail-view.test.tsx`, re-apply the two resurrect tests / our test changes, `git add`, re-run `land` → it resumes and pushes.
- **Memory regression gotcha:** an integration can replace `.kanban/memory.md` with an older consolidation commit (seen: `867c170a` rewrote the ~86-line memory back to ~50 lines; `3af5ad51` carried it forward). A merged, conflict-free memory sitting staged in the worktree is published by one more `kanban task land` (memory-only commit, no history rewrite); otherwise the next automatic consolidation re-derives it from the intact archive.

## Status
- **Nothing awaiting approval; no open plans.** Latest batch was more verbatim copies of the already-delivered accent `3af5ad51` landing report — pure no-ops.
- **Dangling-`tool_use` automatic repair landed** at `d24d21a6` (pushed). `origin/rkc-custom` later `1dda83ac`, then accent work on top.
- **Outstanding: publish the corrected `.kanban/memory.md`** — the merge result (~80 lines, no conflict markers, keeps the Web UI conventions / accent notes) is **staged but uncommitted** in this worktree. One more `kanban task land` from here ships it. Do not describe the worktree as clean until that lands.
- Earlier: all three initial workstreams landed via `kanban task land`, commit **`89b59567`** ("Landed", pushed). First attempt paused on three overlapping files (base had moved, sibling landings); resolution used the paused-land pattern above, then resumed and pushed.
- Later read-only inspection: worktree clean at **`2779c0d0`** (before accent edits).
- Validation at last full run: `npm run typecheck` clean, `npm run lint` clean (651 files), `npm run test:fast` **1079 passed / 109 files**, web-ui `tsc --noEmit` clean, web-ui `vitest` **711 passed / 100 files**, `biome check` clean on touched files. Post-`89b59567`: `test:fast` 1062 passed, web suite 710 passed, web-ui typecheck clean.
- Still-unresolved earlier item: **new-task dialog / prompt-composer sizing** — plan delivered, never approved, no files modified, no further instruction since. Do not repost; wait for answers to its open questions.

## Shipped: phantom "Thinking…" / resurrect fix
- Selecting an `in_progress`/`review` card after a runtime restart ran resurrect → `startTaskSession({ resume: true })`. For the native Cline agent this was broken at two layers:
  1. **Empty prompt** (`resolveTaskSessionPrompt` leaves empty prompts untouched) → `shouldSendInitialTurn` false → no turn, no model call; the summary was rebuilt from `createDefaultSummary`, dropping `GIT_STATUS`/`KANBAN_STATUS`, final-message line, warning, context figures and turn checkpoints.
  2. The SDK still created a real session; `@clinebot/core` upserts every new session row as `status: "running"` and emits `{type:"status"}`, which `cline-event-adapter` promoted to `running` — nothing ever settled it. `showAgentProgressIndicator = state === "running"` left the spinner forever and a reply was **steered** into a nonexistent turn.
- `runtime.sendTaskChatMessage` already cold-starts a persisted session on first send, so eager resume bought nothing.
- **Fix:** no eager resume on hand-off; the first user message cold-starts the session, preserving rebuilt summary fields (`GIT_STATUS`/`KANBAN_STATUS`, final-message line, warning, context figures, turn checkpoints). See repo history `89b59567`.

## Shipped: dangling `tool_use` / `AI_MissingToolResultsError` automatic repair
- **New module `src/cline-sdk/cline-tool-history-repair.ts`** — pure, non-mutating repair of a persisted session snapshot: drops an assistant `tool_use` with no `tool_result` (and orphan results), reports discarded call ids. Also owns the error predicate and the two one-line notices (recovery = "Kanban resumed the request", repair = "type a message"; neither prescribes a user action).
- **`cline-session-runtime.ts`** — repairs `initialMessages` at the single hand-off seam every start/restore/cold start passes through (~`:250`); rides the notice back on the existing `warnings → warningMessage` path.
- **`cline-task-session-service.ts`** — detects the failure from both the thrown send and the agent `error` event (deduped across the SDK's `error` + `run-failed` pair), writes **one** notice, retires the poisoned session with the **runtime-level `stopTaskSession`** (never the service one — that writes `interrupted` and moves the card to Done), then repairs and re-dispatches the same prompt **once** on a fresh session. No loop, no user action.
- Needs the failed turn's prompt: `lastDispatchedPromptByTaskId` recorded by `sendTaskSessionInput` and `recoverDroppedSteerInputs`; cleared on stop/clear/abort. No prompt (restore/resume/reload) → repair-only, card lands ready for "continue pls". A generation guard resets per real turn start so recovery can't fire twice; a failed retry is never retried (one error line, `awaiting_review`).
- Recovery is registered as the task's in-flight start so a send arriving in the same moment waits instead of dispatching into the dying session. Steer receipts are cleared on retirement so `recoverDroppedSteerInputs` can't re-dispatch the same text.
- **Decided behaviour:** restore from Done / reopen repairs history on hand-off with **no turn dispatched**; send failure auto-recovers exactly once; a failed retry stops with one line at `awaiting_review`; historical tool call renders as interrupted, not a spinner; repair/recovery note emitted **once** per event and never asks the user to retry a tool call.
- **Spend:** the retried turn is a real turn on the same summary — `accumulateUsage` adds deltas, summary never rebuilt — so the duplicated prompt is counted (pinned by a 0.25 → 0.75 test). `@clinebot/core` likely persists the user prompt before the model call, so it may appear twice in model context for that turn (transcript still shows once).
- **`cline-message-repository.ts`** — a persisted call with no result hydrates as interrupted (`tool_call_end` + error), not a spinner.
- **`cline-session-state.ts` + `trpc/runtime-api.ts`** — new `joinSessionWarningMessages`, used by **all** writers of `warningMessage`; repair and `WORKTREE_REBUILD_RETRY_HINT` notes compose instead of overwriting (they raced in both directions; compose sites `cline-task-session-service.ts:823-829` / `:1035-1041`, `trpc/runtime-api.ts:355-358` / `:777-780`). The `startTaskSession` return/background race makes a single-writer assumption wrong either way.
- Scope: native Cline sessions only. Tests cover repair helper, runtime hand-off, hydration close-out, recovery-once, no second retry, repair-only on restore, no recovery without a recorded prompt, unrelated-error passthrough, spend, warning composition, dedupe across `error` → `run-failed`.
- Docs: `AGENTS.md` entry, `STRUCTURE.md` module + invariant, `docs/dangling-tool-call-upstream.md` (upstream SDK should close a cancelled call with an error result and/or sanitise before conversion), `TODO.md` Shipped, `IMPLEMENT.md` cleared.

- Landed as commit **`3af5ad51`**, pushed to `origin/rkc-custom` (origin == local `rkc-custom` == HEAD; user checkout fast-forwarded). Contains exactly 7 files: button variant, action row, test, `AGENTS.md`, `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`.
- The land paused once on the 30 s limit (memory conflict), resumed on retry, and merged memory twice via a sibling landing; no hand-run git.
## Shipped: accent `Open Feature Branch` button
- `web-ui/src/components/ui/button.tsx` gained `ButtonVariant` `accent` — muted primary `bg-accent/10 text-accent border border-accent/30 hover:bg-accent/20 active:bg-accent/30`, built on `--color-accent` (theme-following: orange/indigo/teal) rather than `--color-status-blue`, mirroring how `primary` behaves.
- `task-action-row.tsx` (~line 138) uses `variant="accent"` for the feature-branch action so the three git landings group; Commit + Push / Open PR stay solid `primary`, knowledge buttons (`Create Project Memory`, `Add to .clinerules`) `default`, Done `danger`.
- `task-action-row.test.tsx` asserts the feature-branch action carries `text-accent`/`bg-accent/10` while both knowledge actions do not (mutation-checked: fails with the `variant` line removed).
- Docs updated (`AGENTS.md` variants list, `STRUCTURE.md` action-row invariants, `TODO.md` Shipped, `IMPLEMENT.md` cleared). Web-UI-only: needs `npm run web:build` + reload (or `web:dev`) to see it live.

## Shipped: auto-continue honesty & diagnostics
- Judge failures now carry a structured `error` and Jev's `P(finished)` as `judgeScore`; the recorded decision also keeps its tier-0 inputs (`marker`, `sessionState`, `planOnlyTurn`, nudges used/budget).
- A nudge's delivery is acknowledged after the send (`sent` / `failed` + `deliveryError`, guarded by the decision's `at`).
- The `stalled` gate compares checkpoint **tree OIDs**, not commit hashes (checkpoint commits always differ by turn number/time).
- The composer renders every stop reason (`auto-continue-diagnostics.tsx`); Settings has the judge-confirmation toggle, threshold presets and an Activity block (`auto-continue-health.tsx`); one shared settings store makes a save reach the board without a reload.
- `runtime.getAutoContinueDiagnostics` aggregates both owners' summaries. Docs: `AGENTS.md`, `STRUCTURE.md`, `TODO.md` Shipped.

## Known fully distilled payloads — none to repost
- Phantom “Thinking…” completion report.
- Land/⇅ memory-divergence diagnosis + P1–P10 / B1–B10 / 7-questions plan.
- Base-ref display completion report; “Locked in — what your seven answers change” plan.
- Land/memory completion report; land rewrite shipped/landed / push-rejected / non-fast-forward reports.
- Blocked landing for `660ca7be` and its resolution; “Cherry-pick onto the live tip worked” report.
- Dangling-`tool_use` diagnosis + repair plan (original 4-part and 5-part variants — all no-ops). “That message is the missing half of the picture” 5-part follow-up (part-5 warning composition + q5) — also 7× verbatim; no-op.
- Revised recovery plan with decided-behaviour table + `autoRecoverInterruptedToolCallTurn` + duplicate-prompt cost. Shipped; **~147 cumulative verbatim copies.** Do not repost.
- Accent-variant / `Open Feature Branch` button completion report — re-sent repeatedly; no-op.
- `3af5ad51` landing report (land output block + 7-file scope + `867c170a` memory regression + staged-memory follow-up + `web:build`/`web:dev` note) — **~62 cumulative verbatim copies** (earlier counts ~38, ~56); no-op.
- New-task dialog / prompt-composer sizing plan (awaiting approval; do not repost).
