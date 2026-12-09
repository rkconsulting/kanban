# Kanban project memory

## Working agreements
- **Plan first:** inspect code, give a concrete plan with exact files/lines/invariants, then stop for explicit approval. Short directives mean *implement, not re-plan*.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state “no files have been modified” even on plan turns.
- **Report once, then wait.** Silence ≠ approval; treat silence as waiting, not a new task. Verbatim re-sends are no-ops: don’t re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, touch files, or tally copy counts.
- **Never re-emit a delivered plan/report.** A turn with no new instruction = awaiting approval. If a nudge is needed: one short line — “Still waiting on approval / go-ahead.” Never the body. Plans live in project memory.
- **Duplicated reports are the biggest noise source.** Any copy is a pure no-op: no re-validation, re-edit, re-report, or tally. Assume “another batch of the same” unless content actually differs. Whole batches of duplicates have already arrived (e.g. one batch = 7 verbatim copies of the 5-part dangling-`tool_use` follow-up + 2 copies of the accent-button report; more repeats in later batches). Known fully distilled payloads, none to repost:
  - Phantom “Thinking…” completion report.
  - Land/⇅ memory-divergence diagnosis + P1–P10 / B1–B10 / 7-questions plan.
  - Base-ref display completion report; “Locked in — what your seven answers change” plan.
  - Land/memory completion report; land rewrite landed / push-rejected / non-fast-forward reports.
  - Blocked landing for `660ca7be` and its resolution; “Cherry-pick onto the live tip worked” landed report.
  - Dangling-`tool_use` diagnosis + repair plan (original 4-part and 5-part variants; the 5-part version has arrived verbatim 7× in one batch and again many times in later batches — all no-ops).
  - “That message is the missing half of the picture” 5-part follow-up (same batch, 7× verbatim, plus repeats later; no-op).
  - Accent-variant / `Open Feature Branch` button completion report (re-sent; no-op).
  - New-task dialog / prompt-composer sizing plan (awaiting approval; do not repost).
- Expect design input beyond the literal ask: sketch what else belongs, converge; don’t implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move items to Shipped in `TODO.md`.
- **Never commit/push/land without explicit go-ahead.** Landing is the user’s call; leave the branch untouched for visual verification if asked. When approved, agents commit in the worktree and stop.
- Hand-run `fetch`/`rebase`/`cherry-pick`/`push` is forbidden unless the user explicitly authorises that specific operation. No force-push, ever.
- **Land from this worktree with `kanban task land`** (`--branch <name>` for a feature branch): commits/squashes, integrates, pushes to base, and fast-forwards the user checkout. `kanban task land --abort` unwinds a paused integration.
- **Active branch here is `rkc-custom`** (not `main`); `--branch` reflects that.
- **Never move/run git in the user’s checkout** at `/Users/rob/dev/projects/kanban` (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command. In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don’t hand-roll it.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- **Runtime staleness gotcha (bites every time):** the always-on `kanban` process runs the *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user’s checkout + restarting `kanban`. A `web-ui`-only change needs `npm run web:build` (or `npm run web:dev` from this worktree against the live runtime on `KANBAN_RUNTIME_PORT`). Land itself was once rejected by this exact staleness.
- Don’t touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in “what’s missing from branch” sweeps.
- Ask before validation suites, except where an approved plan already authorised them.
- **Small-file rule:** split rather than grow a file past ~hundreds of lines; extract a shared helper rather than copying a block a third time.
- Mutation-check new tests: confirm each fails without its fix.

## Status
- All three earlier workstreams landed via `kanban task land`, commit **`89b59567`** (“Landed”, pushed). Worktree clean, `HEAD == origin/rkc-custom`, user checkout fast-forwarded. First attempt paused on three overlapping files (base had moved, sibling landings); resolution pattern that worked: keep both shipped sections in `IMPLEMENT.md`/`TODO.md` (ours on top), take base’s rewritten default-base-ref tests in `card-detail-view.test.tsx` then re-apply the two resurrect tests, `git add`, re-run land → resumed and pushed. Post-resolution: `npm run test:fast` 1062 passed, web suite 710 passed, web-ui typecheck clean.
- A later read-only inspection found the worktree clean at **`2779c0d0`** (before the accent edits below).
- **Web-UI accent variant: implemented, validated, NOT committed/landed** — awaits go-ahead for `kanban task land`.
- **Dangling-`tool_use` repair (5-part plan): not approved, no files modified.** Blocked on the user’s answers to open questions 1–5.
- **New-task dialog / prompt-composer sizing: plan delivered, not approved, no files modified.** Awaiting answers to its open questions.
- Latest activity batch contained **only duplicates** of the 5-part repair follow-up and the accent report — nothing new, no action taken.

## Shipped: phantom “Thinking…” / resurrect fix
Selecting an `in_progress`/`review` card after a runtime restart ran resurrect → `startTaskSession({ resume: true })`. For the native Cline agent this was broken at two layers:
1. **Empty prompt** (`resolveTaskSessionPrompt` leaves empty prompts untouched) → `shouldSendInitialTurn` false → no turn, no model call; the summary was rebuilt from `createDefaultSummary`, dropping `GIT_STATUS`/`KANBAN_STATUS`, final-message line, warning, context figures and turn checkpoints.
2. The SDK still created a real session; `@clinebot/core` upserts every new session row as `status: "running"` and emits `{type:"status"}`, which `cline-event-adapter` promoted to `running` — nothing ever settled it. `showAgentProgressIndicator = state === "running"` left the spinner forever and a reply was **steered** into a nonexistent turn.
- `runtime.sendTaskChatMessage` already cold-starts a persisted session on first send, so eager resume bought nothing.
- **Fix 1:** `src/cline-sdk/cline-event-adapter.ts` — a session-status event no longer promotes a settled summary to `running`; only real turn activity does.
- **Fix 2:** `web-ui/src/components/card-detail-view.tsx` — `useTaskSessionResurrect` skipped when the native chat owns the card, so a review card waits for the user. A **CLI terminal is still resumed** on selection (a PTY can’t be typed into without a live process).
- **Fix 3:** `src/cline-sdk/session-summary-carry.ts` + `startTaskSession` — a rebuilt summary keeps the agent’s last report, activity line, warning, context figures and turn checkpoints on **both** rebuild paths. Spend travels separately as `carriedCost`.

## Implemented, not landed: muted-primary (accent) button
- `web-ui/src/components/ui/button.tsx` — new `ButtonVariant` `accent`: `bg-accent/10 text-accent border border-accent/30 hover:bg-accent/20 active:bg-accent/30`. Built on `--color-accent` (not `--color-status-blue`) so it follows the active theme like `primary`.
- `web-ui/src/components/detail-panels/task-action-row.tsx` (~:138) — `variant="accent"` on the `Open Feature Branch` action only; Commit + Push / Open PR stay solid `primary`, knowledge buttons (`Create Project Memory`, `Add to .clinerules`) stay `default`, Done stays `danger`. Intent: the three git landings read as one group.
- `task-action-row.test.tsx` — asserts the feature-branch action carries `text-accent`/`bg-accent/10` while both knowledge actions do not (mutation-checked).
- Docs updated: `AGENTS.md` variants list, `STRUCTURE.md` action-row invariants, `TODO.md` Shipped entry; `IMPLEMENT.md` empty.
- Validation: web-ui `tsc --noEmit` clean; `vitest run` **711 passed / 100 files**; `biome check` clean on touched TS files.

## Pending plan: dangling `tool_use` repair (5 parts)
**Symptom pair, causally linked, on restored cards:** the AI SDK throws `AI_MissingToolResultsError` from `convertToLanguageModelPrompt`, and the card also shows Kanban’s own rebuild notice (not an error).
- Causation: drag to Done → `web-ui/src/hooks/use-linked-backlog-task-actions.ts:169-170` calls `stopTaskSession(task.id)` then `cleanupTaskWorkspace(task.id)`. A mid-tool-call stop persists the assistant `tool_use` but never a `tool_result`. Restore rebuilds the worktree → rebuild notice; rehydration feeds the unpaired call back to the SDK → `AI_MissingToolResultsError`. Pause, image-reply interrupts and a killed runtime produce the same shape.
- Rebuild notice text: `src/workspace/task-worktree.ts` `WORKTREE_REBUILD_RETRY_HINT` (~:356) used at ~:601/:604; set on `summary.warningMessage` via `noteTaskSessionWarning` from `src/trpc/runtime-api.ts` (~:355 restore, ~:777 cold start on send); documented in `AGENTS.md:198`, `STRUCTURE.md:151-155`. Its “retry it” advice is misleading here — the conversation is broken before any tool runs.
- **Cannot rewrite stored history:** `@clinebot/core` exposes `readMessages` but no history write (`ClineCore.d.ts`). The only seam is what Kanban hands to the SDK, so repair at read time (idempotent, no side effects).
- Parts 1–4: repair helper + sanitize at `src/cline-sdk/cline-session-runtime.ts:250`; retire a poisoned live session via the **runtime-level** stop (never the service `stopTaskSession`, which writes `interrupted` and moves the card to Done); close dangling historical tool calls at hydration so the restored transcript doesn’t spin.
- **Part 5 — warnings must compose, not overwrite:** `noteTaskSessionWarning` (`cline-task-session-service.ts:1239-1248`) *sets* `warningMessage`, and `startTaskSession` returns (`:856`) while its background start (`:761-846`) emits start warnings afterwards, so the worktree notice and repair notice silently eat each other. Fix: `joinSessionWarningMessages(existing, next)` (dedupe identical, join with a space) in `src/cline-sdk/cline-session-state.ts`, used at `startTaskSession:823-829`, `sendTaskSessionInput:1035-1041`, and both `runtime-api` call sites. Only `cline-task-session-service.test.ts:536` pins an exact string; it still passes when the other side is null.
- Tests planned: the four originals plus `runtime-api.test.ts` (restore keeps both repair + worktree warnings, both arrival orders; existing exact-string assertions stay green) and `cline-task-session-service.test.ts` (late warning composes).
- Rejected alternative: cleaning persisted history at Done time via a cold-started repaired session immediately stopped — adds a session per Done move, races the worktree delete, and read-time repair is idempotent anyway.
- Open questions awaiting answers (recommendations): (1) auto re-dispatch after retiring a poisoned session? → no, user retries. (2) repair warning per session start vs `reportRuntimeWarning` only? → warning. (3) show dropped call as synthetic interrupted tool result? → yes. (4) scope repair to native Cline sessions? → yes. (5) keep `WORKTREE_REBUILD_RETRY_HINT` as-is? → yes (accurate; `runtime-api.test.ts` pins the text).
- Note: line numbers above are anchors from inspection and may drift by a few lines; re-verify by symbol name.

## Pending plan: new-task dialog / prompt-composer sizing
Goal: make long prompts easier to see in the New/Edit task dialog without enlarging the compact backlog inline editor.
- Current caps: dialog `contentClassName="max-w-2xl"` (672 px) at `web-ui/src/components/task-create-dialog.tsx:488`; primitive dialog `max-h-[85vh]` at `ui/dialog.tsx:38` with scrolling body. Composer `minHeight: 80` (~3 lines) and `TEXTAREA_MAX_HEIGHT = 200` (~9 lines) at `task-prompt-composer.tsx:26/:78/:391-392`. Only consumers: `task-create-dialog.tsx:493`, `task-inline-create-card.tsx:234`.
- **Plan 1 — widen dialog:** `max-w-2xl` → `!max-w-3xl` (672 → 768 px). Use `!` because `cn` is a plain join, **not** `tailwind-merge`; established pattern is `!max-w-[780px]` (`runtime-settings-dialog.tsx:975`) and `!max-w-[720px]` (`project-memory-dialog.tsx:24`). Mobile unaffected: `.kb-dialog-content` (`globals.css:1167-1177`) forces `max-width: none` at ≤768 px.
- **Plan 2 — composer props:** add optional `minHeight`/`maxHeight` (defaults `COMPOSER_MIN_HEIGHT = 80`, `TEXTAREA_MAX_HEIGHT = 200`), thread through both the `autoResizeTextarea` clamp (`:78`, add `maxHeight` to `useCallback` deps) and inline style (`:391-392`). These must move together or the box visually caps at one value and scrolls at another.
- Dialog passes `minHeight={140}` / `maxHeight={320}` (~6 lines empty, ~16 visible max). Inline backlog card passes nothing and keeps 80/200 because the column is ~360 px wide and a taller box would push settings/actions off-card. That is why the values become props, not a bumped constant.
- Docs: `STRUCTURE.md` § “New task dialog (draft guard)” + one `AGENTS.md` line — composer is shared; don’t raise the global max to grow the dialog.
- Tests: extend `task-create-dialog.test.tsx` for dialog textarea `minHeight: 140`/`maxHeight: 320` and `task-inline-create-card.test.tsx` for 80/200 defaults. Assertions read inline styles, which are the real contract (`resize: none` makes height code-owned).
- Deliberately not doing: `resize: vertical` (auto-resize clobbers it), flex/measurement fill, raising `max-h-[85vh]` (body scrolls already), viewport-relative `maxHeight` via `useWindowSize`.
- Behaviour changes: dialog 768 px wide yes; dialog prompt box starts ~6 lines and grows to ~320 px yes; inline backlog editor unchanged no; runtime/server/prompt text/shortcuts/draft guard/footer no; mobile no.
- Open questions (recommendations): (1) `max-w-3xl` vs `!max-w-[820px]` → **3xl**. (2) `140/320` vs `160/400` → **140/320** (400 can scroll the settings block on ~800 px-tall windows). (3) Add tests and run `tsc --noEmit`, the two targeted vitest files, `biome check`? → **yes to all**. (4) Visual verify with `npm run web:dev` against live runtime? → **only if wanted**.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then edit. Web-UI-only: needs `npm run web:build` + reload (or `web:dev` from this worktree) to see it in the dogfood app.

## Validation commands
- Server: `npm run test:fast`; web-ui: `npx tsc --noEmit`, `npx vitest run`; lint via `npx biome check <files>`.
- Build for the live runtime: `npm run build` (+ restart `kanban`); web-ui bundle: `npm run web:build`, or `npm run web:dev` from this worktree.
