# Kanban project memory

## Working agreements
- **Plan first:** inspect code, give a concrete plan with exact files/lines/invariants, then stop for explicit approval. Short directives mean *implement, not re-plan*.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state “no files have been modified” even on plan turns.
- **Report once, then wait.** Silence ≠ approval; silence = waiting, not a new task. Verbatim re-sends are no-ops: don’t re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, touch files, or tally copy counts.
- **Never re-emit a delivered plan/report.** A turn with no new instruction = awaiting approval. If a nudge is needed: one short line — “Still waiting on approval / go-ahead.” Never the body. Plans live in project memory.
- **Duplicated reports are the biggest noise source.** Any copy is a pure no-op: no re-validation, re-edit, re-report, or tally. Assume “another batch of the same” unless content actually differs.
  - Revised dangling-`tool_use` recovery plan: **~147 cumulative verbatim copies**.
  - Accent `3af5ad51` landing report: **~62 cumulative verbatim copies** (earlier counts ~38 / ~56; each rise from a fresh batch of ~6–18 identical re-sends). Nothing to repost.
  - New-task dialog / prompt-composer sizing plan: **~7 cumulative verbatim copies**; do not repost.
  - `d24d21a6` dangling-repair landing report: 1 copy re-sent; no-op.
  - Other payloads: 7 copies of the 5-part follow-up; 2 copies of the accent-button completion report.
- Expect design input beyond the literal ask: sketch what else belongs, converge; don’t implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move items to Shipped in `TODO.md`.
- **Docs are part of “done”:** `AGENTS.md` (conventions), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared.
- Don’t touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in “what’s missing from branch” sweeps.
- Ask before validation suites, except where an approved plan already authorised them.
- **Small-file rule:** split rather than grow a file past ~hundreds of lines; extract a shared helper rather than copying a block a third time.
- Mutation-check new tests: confirm each fails without its fix.
- **UX framing rule:** never tell the user to do something they cannot do (e.g. “retry the tool call”). The app repairs and resumes; the user only types a message.

## Git & landing
- **Never commit/push/land without explicit go-ahead.** Landing is the user’s call; leave the branch untouched for visual verification if asked. When approved, agents commit in the worktree and stop.
- Hand-run `fetch`/`rebase`/`cherry-pick`/`push` is forbidden unless the user explicitly authorises that specific operation. No force-push, ever.
- **Land from this worktree with `kanban task land`** (`--branch <name>` for a feature branch): commits/squashes, integrates, pushes to base, and fast-forwards the user checkout. `kanban task land --abort` unwinds a paused integration.
- **Active branch here is `rkc-custom`** (not `main`); `--branch` reflects that.
- **Never move/run git in the user’s checkout** at `/Users/rob/dev/projects/kanban` (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command. In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don’t hand-roll it.
- **`land` can outrun the 30 s command limit** mid-integration and leave a paused rebase (common trigger: `.kanban/memory.md` conflict). Just retry `kanban task land` — it resumes; no hand-run git.
- Kanban’s own `resolveKanbanFileConflicts` → `mergeProjectMemoryContent` merges `.kanban/memory.md` during integration, and may run more than once if a sibling task lands on `rkc-custom` mid-flight (seen: `36a64c78` → `079f31b6` → …).
- **Paused land on overlapping files** (base moved due to a sibling landing): keep both shipped sections in `IMPLEMENT.md`/`TODO.md` (ours on top), take base’s rewritten default-base-ref tests in `card-detail-view.test.tsx`, re-apply the two resurrect tests / our test changes, `git add`, re-run `land` → it resumes and pushes.
- **Memory regression gotcha:** an integration can replace `.kanban/memory.md` with an older consolidation commit (seen: `867c170a` rewrote the ~86-line memory back to ~50 lines; `3af5ad51` carried it forward). A merged, conflict-free memory sitting staged in the worktree is published by one more `kanban task land` (memory-only commit, no history rewrite); otherwise the next automatic consolidation re-derives it from the intact archive.

## Runtime / build gotchas
- **Runtime staleness (bites every time):** the always-on `kanban` process runs *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user’s checkout + restarting `kanban`. A `web-ui`-only change needs `npm run web:build` + reload, or `npm run web:dev` from this worktree against the live runtime on `KANBAN_RUNTIME_PORT`. Land itself was once rejected by this exact staleness.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.

## Web UI conventions
- **`cn` is a plain class join, not `tailwind-merge`.** To override a primitive’s own class (e.g. `Dialog`’s `max-w-lg`) you must use the `!` prefix; established patterns are `!max-w-[780px]` (`runtime-settings-dialog.tsx`) and `!max-w-[720px]` (`project-memory-dialog.tsx`).
- `Dialog` primitive caps height at `max-h-[85vh]` with a scrolling body (`overflow-y-auto flex-1 min-h-0`) — dialog height is rarely the constraint; width and inner-box caps are.
- `.kb-dialog-content` (`globals.css`) sets `max-width: none` at ≤768 px, so width caps don’t affect mobile.
- `task-prompt-composer.tsx` is a shared textarea used by exactly two consumers: `task-create-dialog.tsx` and `task-inline-create-card.tsx`. Its height is decided in **two** places that must move together: the JS auto-resize clamp (`TEXTAREA_MAX_HEIGHT = 200`) and the inline `minHeight`/`maxHeight` style. `resize: none` means height is entirely code-owned, so tests assert inline styles.
- **Font/spacing/variant lists live in `AGENTS.md`;** action-row variant assignments are invariants in `STRUCTURE.md`.

## Status
- **Worktree clean at `1dda83ac`**; local `rkc-custom` == `origin/rkc-custom`. Nothing staged, nothing to publish — the earlier “staged but uncommitted `.kanban/memory.md`” item is **resolved** (the background project-memory pass is the trailing commit on `1dda83ac`, which contains `d24d21a6`).
- **Open plan, no approval yet: new-task dialog / prompt-composer sizing.** No files modified. Recommendations: `!max-w-3xl` (768 px) on `task-create-dialog.tsx`, new `minHeight`/`maxHeight` props on `TaskPromptComposer` with `140/320` in the dialog and `80/200` defaults in the inline card, one invariant each in `STRUCTURE.md`/`AGENTS.md`, plus a test asserting inline styles and authorisation to run `tsc --noEmit`, two vitest files, `biome check`. Four open questions await the user; do not repost.
- **Dangling-`tool_use` automatic repair landed** at `d24d21a6` (pushed), now contained in `1dda83ac`.
- **Accent `Open Feature Branch` landed:** commit `3af5ad51` pushed to `origin/rkc-custom` (user checkout fast-forwarded). Exactly 7 files: button variant, action row, test, `AGENTS.md`, `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`. Land paused once on the 30 s limit (memory conflict), resumed on retry, merged memory twice via a sibling landing; no hand-run git.
- Earlier: all three initial workstreams landed via `kanban task land`, commit **`89b59567`** (“Landed”, pushed) after one paused-land resolution on three overlapping files.
- Later read-only inspection: worktree clean at **`2779c0d0`** (before accent edits).
- Validation at last full run: `npm run typecheck` clean, `npm run lint` clean (651 files), `npm run test:fast` **1079 passed / 109 files**, web-ui `tsc --noEmit` clean, web-ui `vitest` **711 passed / 100 files**, `biome check` clean on touched files. Post-`89b59567`: `test:fast` 1062 passed, web suite 710 passed.

## Shipped: phantom “Thinking…” / resurrect fix
Selecting an `in_progress`/`review` card after a runtime restart ran resurrect → `startTaskSession({ resume: true })`. For the native Cline agent this was broken at two layers:
1. **Empty prompt** (`resolveTaskSessionPrompt` leaves empty prompts untouched) → `shouldSendInitialTurn` false → no turn, no model call; the summary was rebuilt from `createDefaultSummary`, dropping `GIT_STATUS`/`KANBAN_STATUS`, final-message line, warning, context figures and turn checkpoints.
2. The SDK still created a real session; `@clinebot/core` upserts every new session row as `status: "running"` and emits `{type:"status"}`, which `cline-event-adapter` promoted to `running` — nothing ever settled it. `showAgentProgressIndicator = state === "running"` left the spinner forever and a reply was **steered** into a nonexistent turn.
- `runtime.sendTaskChatMessage` already cold-starts a persisted session on first send, so eager resume bought nothing.
- **Fix:** no eager resume on hand-off; the first user message cold-starts the session, preserving rebuilt summary fields (`GIT_STATUS`/`KANBAN_STATUS`, final-message line, warning, context figures, turn checkpoints). See repo history `89b59567`.

## Shipped: dangling `tool_use` / `AI_MissingToolResultsError` automatic repair
- **New module `src/cline-sdk/cline-tool-history-repair.ts`** — pure, non-mutating repair of a persisted session snapshot: drops an assistant `tool_use` with no `tool_result` (and orphan results), reports discarded call ids. Also owns the error predicate and the two one-line notices (recovery = “Kanban resumed the request”, repair = “type a message”; neither prescribes a user action).
- **`cline-session-runtime.ts`** — repairs `initialMessages` at the single hand-off seam every start/restore/cold start passes through (~`:250`); rides the notice back on the existing `warnings → warningMessage` path.
- **`cline-task-session-service.ts`** — detects the failure from both the thrown send and the agent `error` event (deduped across the SDK’s `error` + `run-failed` pair), writes **one** notice, retires the poisoned session with the **runtime-level `stopTaskSession`** (never the service one — that writes `interrupted` and moves the card to Done), then repairs and re-dispatches the same prompt **once** on a fresh session. No loop, no user action.
- Needs the failed turn’s prompt: `lastDispatchedPromptByTaskId` recorded by `sendTaskSessionInput` and `recoverDroppedSteerInputs`; cleared on stop/clear/abort. No prompt (restore/resume/reload) → repair-only, card lands ready for “continue pls”. A generation guard resets per real turn start so recovery can’t fire twice; a failed retry is never retried (one error line, `awaiting_review`).
- Recovery is registered as the task’s in-flight start so a send arriving in the same moment waits instead of dispatching into the dying session. Steer receipts are cleared on retirement so `recoverDroppedSteerInputs` can’t re-dispatch the same text.
- **Decided behaviour:** restore from Done / reopen repairs history on hand-off with **no turn dispatched**; send failure auto-recovers exactly once; a failed retry stops with one line at `awaiting_review`; historical tool call renders as interrupted, not a spinner; repair/recovery note emitted **once** per event and never asks the user to retry a tool call.
- **Spend:** the retried turn is a real turn on the same summary — `accumulateUsage` adds deltas, summary never rebuilt — so the duplicated prompt is counted (pinned by a 0.25 → 0.75 test). `@clinebot/core` likely persists the user prompt before the model call, so it may appear twice in model context for that turn (transcript still shows once).
- **`cline-message-repository.ts`** — a persisted call with no result hydrates as interrupted (`tool_call_end` + error), not a spinner.
- **`cline-session-state.ts` + `trpc/runtime-api.ts`** — new `joinSessionWarningMessages`, used by **all** writers of `warningMessage`; repair and `WORKTREE_REBUILD_RETRY_HINT` notes compose instead of overwriting (they raced in both directions; compose sites `cline-task-session-service.ts:823-829` / `:1035-1041`, `trpc/runtime-api.ts:355-358` / `:777-780`). The `startTaskSession` return/background race makes a single-writer assumption wrong either way.
- Scope: native Cline sessions only. Tests cover repair helper, runtime hand-off, hydration close-out, recovery-once, no second retry, repair-only on restore, no recovery without a recorded prompt, unrelated-error passthrough, spend, warning composition, dedupe across `error` → `run-failed`.
- Docs: `AGENTS.md` entry, `STRUCTURE.md` module + invariant, `docs/dangling-tool-call-upstream.md` (upstream SDK should close a cancelled call with an error result and/or sanitise before conversion), `TODO.md` Shipped, `IMPLEMENT.md` cleared.

## Shipped: accent `Open Feature Branch` button
- `web-ui/src/components/ui/button.tsx` gained `ButtonVariant` `accent` — muted primary `bg-accent/10 text-accent border border-accent/30 hover:bg-accent/20 active:bg-accent/30`, built on `--color-accent` (theme-following: orange/indigo/teal) rather than `--color-status-blue`, mirroring how `primary` behaves.
- `task-action-row.tsx` (~line 138) uses `variant="accent"` for the feature-branch action so the three git landings group; Commit + Push / Open PR stay solid `primary`, knowledge buttons (`Create Project Memory`, `Add to .clinerules`) `default`, Done `danger`.
- `task-action-row.test.tsx` asserts the feature-branch action carries `text-accent`/`bg-accent/10` while both knowledge actions do not (mutation-checked: fails with the `variant` line removed).
- Docs updated (`AGENTS.md` variants list, `STRUCTURE.md` action-row invariants, `TODO.md` Shipped, `IMPLEMENT.md` cleared). Web-UI-only: needs `npm run web:build` + reload (or `web:dev`) to see it live.

## Known fully distilled payloads — none to repost
- Phantom “Thinking…” completion report.
- Land/⇅ memory-divergence diagnosis + P1–P10 / B1–B10 / 7-questions plan.
- Base-ref display completion report; “Locked in — what your seven answers change” plan.
- Land/memory completion report; land rewrite shipped/landed / push-rejected / non-fast-forward reports.
- Blocked landing for `660ca7be` and its resolution; “Cherry-pick onto the live tip worked” report.
- Dangling-`tool_use` diagnosis + repair plan (original 4-part and 5-part variants). “That message is the missing half of the picture” 5-part follow-up (part-5 warning composition + q5) — 7× verbatim; no-op.
- Revised recovery plan with decided-behaviour table + `autoRecoverInterruptedToolCallTurn` + duplicate-prompt cost. Shipped; **~147 cumulative verbatim copies.**
- `d24d21a6` / `1dda83ac` dangling-repair landing report (land output block, validation counts, memory-conflict resolution) — re-sent once; no-op.
- `3af5ad51` landing report (land output block + 7-file scope + `867c170a` memory regression + staged-memory follow-up + `web:build`/`web:dev` note) — **~62 cumulative verbatim copies**; no-op.
- Accent-variant / `Open Feature Branch` button completion report — re-sent repeatedly (2 copies); no-op.
- New-task dialog / prompt-composer sizing plan (awaiting approval; do not repost).
