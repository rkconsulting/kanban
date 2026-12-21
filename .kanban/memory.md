# Kanban — project memory

## Start here (hard protocol)

- **Stall mode is the dominant failure.** Sessions re-emit the plan verbatim (inspection summaries, numbered steps, code sketches, rejected alternatives, validation lists, "open questions", "May I proceed?") sometimes several copies per batch, with **zero edits and zero new facts**. The re-dumped text contains nothing this memory lacks; re-reading the incoming text, checking which files exist, or "confirming the shape" is the stall, not progress. The only missing artifact is the code.
- **The tell:** any turn whose first content restates the design is the stall. Do not re-inspect, re-count, re-plan, diff, summarise, or re-emit any map below.
- **Copies per batch are deliberately not tracked** — any tally goes stale within a batch and the bookkeeping *is* the failure mode.
- **First action must be a tool call that edits a file.** No prose before it. Never end a turn with a question or approval request — the user never answers them.
- A repeated plan is **not approval**; "May I proceed?" is stale text, not a request. Do not answer it or ask the user anything.
- **Pick the recommended default and implement.** Every "shall I / which shape?" is already resolved (see settled decisions); option menus are the stall. Record choices in code/docs, never as a question.
- A tool call that errors gets fixed by another tool call. A session with no edits has stalled; the only recovery is an edit.
- **Orient with at most one cheap check, then edit**: does `src/core/task-spend.ts` exist? does `runtimeProjectSummarySchema` have `runningTaskCount`? Whatever is missing is the work — continue top-down in the same session, keep going after each land; never restart at the top of a map.
- **Forbidden (each is a regression):** re-emitting or re-approving a plan or inspection summary; reproducing or re-asking "open questions"; answering "May I proceed?" or asking the user anything; tallying how many times a plan was emitted; plan bookkeeping or narration of prior sessions.
- A's Q1–Q3 are already answered by the frozen design answers below; nothing is blocked. `IMPLEMENT.md` is another workstream's live plan — **never touch it**.
- Order of work: **spend guard** (current) → **A** (per-project spinners) → **B** (scroll-to-bottom). B may go first if the user names it.

## Workstreams

- **Spend guard** — machine-wide confirm-every-$X guard on total task spend (current work item).
- **A — per-project "agent working" spinners** in sidebar project rows: 12 px spinner at the far left of the count-pill line; header total becomes cross-project.
- **B — transcript "scroll to bottom" control sits one status-band too high**: anchored to the inner scroller wrapper instead of the column that ends at the composer.

## User preferences / interaction rules

- The user **never answers plan-approval questions**. Asking burns whole sessions.
- A repeated message is not new scope. Do not re-ask decisions recorded here.
- When a design has open questions: pick the recommended default, implement, record the choice — not as a question.
- Never output a plan, an inspection summary, or a diff narration.

## Working agreement / conventions

- Keep changes **O(1) in card count**; no per-card fetches, no board reads on the hot path.
- Repo test rule: mutation-check new guards (revert each once, watch it fail, restore) before claiming done.
- Docs are part of "done": `AGENTS.md`, `STRUCTURE.md`, `TODO.md` (→ Shipped), `CHANGELOG-RKC.md` (→ Unreleased). `IMPLEMENT.md` untouched.
- Real-browser verification uses Chrome: `chromium.launch({ channel: "chrome" })`. Worktree UI check: `npm run web:dev` (UI on 4173, runtime on 3484).
- Web-UI value imports from `src/` need aliases in **all three**: `web-ui/tsconfig.json`, `web-ui/vite.config.ts`, `web-ui/vitest.config.ts`.
- `exactOptionalPropertyTypes` is on — optional fields need conditional spread.
- Anything cross-workspace must be aggregated runtime-side; the web stream filters by active workspace.
- Settings files: load/save under `lockedFileSystem`, corrupt file → defaults, env-var path override, mirror `src/auto-continue/auto-continue-settings.ts`.
- Existing patterns to copy rather than invent: `auto-continue-query.ts`, `use-auto-continue-settings.ts`, `runtime-settings-dialog.tsx` nav+header pairing, `formatCostUsd`.

## Current work item: task spend guard (confirm-every-$X)

Goal: machine-wide guard on a task's **total spend** (carried + agent + auto-continue — exactly the figure the cost pill shows). Allowance = `step × everyUsd`, step starts at 1 → prompts at $5, $10, $15… Settings at `~/.cline/kanban/spend-guard.json`: `enabled` (**default off**), `everyUsd` (**default 5**). At the allowance the **runtime** aborts the turn (`abortTaskSession`, the Pause machinery), stamps `spendGuardPending` on the session summary, and the browser shows a modal quoting current spend → **Confirm & continue** / **Stop here**. Confirm raises `step = floor(spent ÷ everyUsd) + 1` and resumes; Stop leaves pending so the next Continue/send re-opens the dialog.

### Settled decisions (implement, never re-ask)

1. Thresholds are **multiples of `everyUsd`**, not "spent + x"; a jump over two multiples prompts once and grants the next multiple above spend.
2. **One request may overshoot** (SDK reports `usage` only after the call) — document in the settings hint, never estimate cost.
3. **Unknown spend never trips**: `null` total (unpriced provider, PTY agent) = no guard, never `$0.00`; a real reported 0 stays 0.
4. Guard is **runtime-enforced**; a blocked send is refused by the runtime (composer already restores the draft). The UI can only ask, never grant.
5. **Auto-continue never nudges past the guard** — skip a guarded task rather than failing `Nudge failed`.
6. **Home agent sessions are guarded too** (dialog titled from the card when one exists, else "Agent session").
7. Guard state lives on the **session summary** → survives reload, runtime restart, second browser; carried across a summary rebuild like spend itself.
8. `/clear` keeps `step`, clears pending; the step is **never lowered**, only raised.

Modal copy: *Spend guard — This task has spent **$7.42**. Allow another **$5.00** (up to **$10.00** in total)?* `[Stop here] [Confirm & continue]`, both figures via `formatCostUsd`.

### Implementation map (top to bottom)

**Contract** — `src/core/api-contract.ts`: `runtimeTaskSessionSummarySchema` gains optional `spendGuardStep?: number` and `spendGuardPending?: { limitUsd; spentUsd; at } | null` (backward compatible with `sessions.json`); new `runtimeSpendGuardSettingsSchema` (`enabled`, `everyUsd`), `…SaveRequestSchema` (both optional), `runtimeTaskSpendGuardConfirmRequestSchema` (`taskId`), `…ResponseSchema` (`ok`, `summary`, `grantedLimitUsd?`, `error?`).

**Runtime**
- `src/core/task-spend.ts` *(new, ~40 lines)*: `resolveTaskSpendUsd(summary)` = carried + `usage.totalCostUsd` + `autoContinueCostUsd`, `null` when nothing priced. **The one total** — guard and web-ui both use it so modal and pill cannot disagree.
- `src/spend-guard/spend-guard-settings.ts` *(new)*: mirror `auto-continue-settings.ts` — env override `KANBAN_SPEND_GUARD_SETTINGS_PATH`, load/save under `lockedFileSystem`, corrupt file → defaults.
- `src/spend-guard/spend-guard.ts` *(new, pure)*: `resolveSpendGuardCheck({ summary, settings }) → { limitUsd, spentUsd, blocked }`, `nextSpendGuardStep(spentUsd, everyUsd)`. No I/O.
- `src/cline-sdk/cline-task-session-service.ts`: (a) in `handleTaskEvent` after `applyClineSessionEvent`, compare to the existing `previousSummary` snapshot — if spend grew and the guard blocks, stamp pending and abort via `markTurnCancelPending` + `abortTaskSession` through a private `stopTurnForSpendGuard` (mirrors `cancelTaskTurn`, activity text "Spend limit reached — confirm to continue"), with a re-entrancy guard so one trip = one abort; no adapter change. (b) `sendTaskSessionInput`: pre-dispatch check **before** touching the transcript; stamp pending and `throw` (runtime-api try/catch → `ok:false`). (c) new `confirmTaskSpendGuard(taskId)` — raise step, clear pending, emit. (d) `clearTaskSession` keeps step, clears pending.
- `src/cline-sdk/session-summary-carry.ts`: carry both new fields (task facts, same rule as `reportedGitStatus`).
- `src/trpc/runtime-api.ts` + `src/trpc/app-router.ts`: `runtime.getSpendGuardSettings` / `saveSpendGuardSettings` (plain, machine-wide like time-tracking) and `runtime.confirmTaskSpendGuard` (`workspaceProcedure` → Cline service; PTY owner answers `ok:false`, `no_cost_data`).

**Web UI**
- New: `src/runtime/spend-guard-query.ts` (shape of `auto-continue-query.ts`), `src/hooks/use-spend-guard-settings.ts`, `src/components/shared/spend-guard-section.tsx` (enable switch, USD input ≥ 0.01, explainer naming the multiples rule + overshoot caveat), `src/hooks/use-task-spend-guard.ts` (`{ pending, taskTitle, confirm, dismiss }`; confirm → `runtime.confirmTaskSpendGuard` then `runtime.sendTaskChatMessage` with the interrupted-turn prompt), `src/components/spend-guard-dialog.tsx` (`ui/dialog`, `formatCostUsd`, mounted once in `App.tsx`).
- `src/components/runtime-settings-dialog.tsx`: add nav id **and** the `SettingsSectionHeader` block, both directly after `auto-continue` (an order test asserts they match).
- `src/utils/task-cost.ts`: delegate the sum to `resolveTaskSpendUsd` via alias `@runtime-task-spend` (value import → **tsconfig + vite + vitest**); keep the breakdown shape/formatting.
- `src/utils/task-session-continue.ts`: export the idle/interrupted prompt constant so the dialog reuses the Continue button's text.
- `src/hooks/use-auto-continue.ts`: skip tasks with `spendGuardPending` at **both** gate sites, next to `autoContinueDisabled`.
- Deliberately untouched: `BoardCard` corner group (a 4th chip would force a `cornerReserveClass` change) and `task-action-row` (no new button).

**Tests (mutation-checked)** — `test/runtime/spend-guard/spend-guard.test.ts` (trip at 1×, repeat at 2×, grant next multiple after a jump, unknown spend never trips, disabled never trips); `…/spend-guard-settings.test.ts` (defaults, corrupt, patch merge, normalisation, env override); `test/runtime/core/task-spend.test.ts` (incl. real 0 stays 0); `test/runtime/cline-sdk/cline-task-session-service.test.ts` (trip stamps + aborts once, blocked send throws without touching transcript, confirm raises step + clears, carried across rebuild, `/clear` keeps step); web-ui `spend-guard-section.test.tsx`, `spend-guard-dialog.test.tsx`, `use-auto-continue` gate.

**Docs** — `AGENTS.md` (one bullet: runtime-enforced, multiples, overshoot inherent, total from `task-spend.ts`), `STRUCTURE.md`, `TODO.md` → Shipped, `CHANGELOG-RKC.md` → Unreleased.

### Known edges

Overshoot of one request is unavoidable; provider without cost data ⇒ inert; two browsers ⇒ confirm is an idempotent runtime mutation, second dialog closes next frame; `exactOptionalPropertyTypes` ⇒ every optional field via conditional spread; blocked auto-nudge is skipped, not failed; the modal only appears for the open project (stream is workspace-scoped) — a background trip just stops and waits.

### Out of scope (record as `TODO.md` follow-ups)

Per-project thresholds, card-corner guard chip, guard for Kanban's auxiliary calls (memory/auto-review), per-task "raise limit" in the composer.

## Next work item: per-project running-task spinners (A)

Start only once the spend guard has landed. Check `runtimeProjectSummarySchema.runningTaskCount`; if absent, this item is open.

Goal: the count-pill line under each project path in the sidebar shows the header's small spinner at the **far left** of the pill row (before `B|n`, `IP|n`, …) for projects with a turn in flight, selected or not.

### Frozen design answers (do not reopen)

1. **Spinner only** in the project row (no number) — the column pills beside it already carry counts; the count lives in the native `title` ("N tasks are running").
2. The header "N tasks running" becomes the **true total across all registered projects**, derived from `projects`, not from the selected workspace's sessions.
3. Position: **far left** of the count-pill line — `[⟳] [B|5] [IP|2] [R|1] [D|12]`.

### Architecture facts (verified by inspection)

- Header readout: `web-ui/src/components/shared/running-task-indicator.tsx` (~39 lines) — 12 px `Spinner`, `text-status-blue`, mono count, hidden at 0, native `title` (deliberately **not** Radix `Tooltip`; card/panel tests have no provider).
- Header feed: `web-ui/src/App.tsx:741` → `countRunningTaskSessions(sessions)` over the **current** workspace only; `web-ui/src/hooks/use-runtime-state-stream.ts` drops `task_sessions_updated` frames whose `payload.workspaceId !== activeWorkspaceId`. The browser therefore **cannot** compute per-project liveness client-side — the count must be produced runtime-side and ride the existing global `projects_updated` frame.
- `RuntimeProjectSummary` (`src/core/api-contract.ts` ~1175) carries `id/path/name/taskCounts` only — no liveness.
- The runtime does know: `src/server/runtime-state-hub.ts` subscribes to every tracked `TerminalSessionManager.onSummary` and `ClineTaskSessionService.onSummary`; `broadcastRuntimeProjectsUpdated` is already global and re-runs on every batched session-summary flush (150 ms).
- Rejected alternatives (do not revisit): reading `sessions.json
