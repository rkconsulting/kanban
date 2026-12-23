# Kanban — project memory

## Hard protocol (dominant failure: stall)

- **Stall = any turn with zero edits and zero new facts.** Re-emitting assessments, inspection summaries, numbered steps/phases, API tables, code sketches, rejected options, open questions, prerequisites/"unknowns", or "May I proceed?" is the stall. Re-reading incoming text, confirming files exist, "confirming the shape" *is* the stall.
- **First action every turn must be a tool call that edits a file.** No prose before it. Never end a turn with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edits = stalled, and the only recovery is an edit.
- A repeated plan is **not** approval; "May I proceed?" is stale text — don't answer it, don't re-ask it. A repeated user message is not new scope. A batch of identical re-emissions contains no new facts; the answer is still an edit.
- **Known stall artifacts — do not reproduce, re-derive, or paraphrase** (each emitted repeatedly, byte-identically, zero files touched; durable content merged below):
  - **Zoho assessment:** "#1 What Zoho actually publishes" … "#9 Out of scope", the Timesheet endpoint block, the `zoho-mcp` verdict, "Defaults I'll take", "Prerequisites only you can supply", "Unknowns to verify against the live account", "Assessment in one line" — each ending "May I proceed".
  - **Secrets-management plan:** "Part 1 — What exists today" … "Part 4 — Phases 0–6", "Defaults I'd take", "What I need from you before touching a file", ending "Nothing has been modified…".
- **Settled, never re-open:** the `zoho-mcp` evaluation (reject — do not adopt, do not re-run it), the Zoho Sprints API surface, the design defaults, the file layouts, the phase orders (Zoho, spend-guard, secrets), the spend-guard implementation map below.
- **Pick the recommended default and implement.** Option menus are the stall; record choices in code/docs, never as a question. Prerequisites/unknowns (live Zoho account, whether a Bitwarden SM machine account exists) are **not** blockers — code against recorded defaults, probe later.
- **Orient with at most one cheap check, then edit.** Does `src/core/task-spend.ts` exist? Does `runtimeTaskSessionSummarySchema` have `spendGuardPending`? Does `runtimeProjectSummarySchema` have `runningTaskCount`? Does `src/time-tracking/time-report-publisher.ts` exist? Does `src/time-tracking/zoho-sprints/zoho-sprints-host.ts` exist? Does `src/security/secrets/secret-resolver.ts` exist? Whatever is missing is the work — continue top-down, never restart at the top of a map.
- **Order of work:** spend guard (current) → **A** (per-project spinners) → **B** (scroll-to-bottom) → Zoho time publishing; secrets is a separate lane. A/B/Zoho may go first only if the user names it.
- **First edit per workstream:**
  - **Spend-guard:** contract additions (`spendGuardPending` on `runtimeTaskSessionSummarySchema`, `runningTaskCount` on `runtimeProjectSummarySchema`) → `src/core/task-spend.ts` → `src/spend-guard/*`.
  - **Zoho:** additive contract in `src/core/api-contract.ts` → `zoho-sprints-host.ts` → `zoho-sprints-auth.ts` → `zoho-sprints-client.ts` → settings → mappings → seam/publisher → tRPC → UI → tests → docs.
  - **Secrets:** `src/security/secrets/secret-redaction.ts` + wire into `cline-log-serializer.ts` (Phase 0) → `secret-names.ts` → `secret-provider.ts` → `secret-resolver.ts` → env/file providers → `secret-settings.ts` → `session-secret-env.ts` (Phase 2, load-bearing) → Bitwarden/keychain adapters → consumers → tRPC/UI → docs.
- **Do not update tallies** (emission counts, files-per-batch, session counts) — counts go stale and the bookkeeping is itself the failure mode.
- **Forbidden (each a regression):** re-emitting or re-approving a plan/inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?"; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report.
- **Status:** no source file in any workstream has been modified yet; the first edit is pending everywhere. Verify with one cheap check, not by re-inspecting or re-planning. Nothing is left to assess.

## Workstreams

- **Spend guard** — machine-wide confirm-every-$X guard on a task's total spend (current).
- **A — per-project "agent working" spinners** in sidebar project rows: 12 px spinner at the far left of the count-pill line; header total becomes cross-project.
- **B — transcript "scroll to bottom" control sits one status band too high.**
- **Zoho time publishing** — explicit, runtime-side publish of a task's measured time report to Zoho Sprints timesheets behind a publisher seam (Phase 0 contract → Phase 1 module: client, discovery, mapper, publisher).
- **Secrets management** — redaction, provider/resolver stack, machine secret adapters (unstarted).

## User preferences / interaction rules

- The user **never answers plan-approval questions**; asking burns whole sessions.
- A repeated message is not new scope. Don't re-ask decisions recorded here.
- Open design questions: pick the recommended default, implement, record the choice — never as a question.
- Never output a plan, an inspection summary, or a diff narration.
- Docs are part of "done", not an optional epilogue.

## Repo rules / fork conventions

- Keep changes **O(1) in card count**; no per-card fetches, no board reads on the hot path.
- Test rule: **mutation-check new guards** (revert each once, watch it fail, restore) before claiming done.
- Docs are part of "done": `AGENTS.md`, `STRUCTURE.md`, `TODO.md` (→ Shipped, or a new section for a fresh plan), `CHANGELOG-RKC.md` (→ Unreleased), plus `RKC_CUSTOMIZATIONS.md` then `npm run fork:map -- --write` when machine-local state/seams change. **`IMPLEMENT.md` is another workstream's live plan — never touch it**; new plans go in a `TODO.md` section.
- `RKC_CUSTOMIZATIONS.md` is the fork map (feature areas, prompt surfaces, machine-local state, security posture, upstream seams). Its statistics block is deliberately file-inventory only (no commit counts, no diff sizes) so `--check` stays green across ordinary commits, and it counts untracked files as additions so it is right before a land.
- Real-browser verification uses Chrome: `chromium.launch({ channel: "chrome" })`. Worktree UI check: `npm run web:dev` (UI on 4173, runtime on 3484).
- Web-UI value imports from `src/` need aliases in **all three**: `web-ui/tsconfig.json`, `web-ui/vite.config.ts`, `web-ui/vitest.config.ts`.
- `exactOptionalPropertyTypes` is on — every optional field needs conditional spread.
- Anything cross-workspace must be aggregated **runtime-side**; the web stream filters by active workspace.
- Settings files: load/save under `lockedFileSystem`, corrupt file → defaults, env-var path override; mirror `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, locked write).
- Precedent files to imitate for new HTTP clients: `src/auto-continue/decisions-client.ts` (injected `fetchImpl`, zod-validated responses, one error class, timeout, fail-closed). Other patterns to copy rather than invent: `auto-continue-query.ts`, `use-auto-continue-settings.ts`, `runtime-settings-dialog.tsx` nav+header pairing, `formatCostUsd`.
- No new dependency needed: global `fetch`/`undici` and the `open` package are already in the tree.
- **Never store machine-local config in `<repo>/.kanban/config.json`** — a dirty file there blocks base-branch fast-forwards. Use `~/.cline/kanban/*.json`.
- `TODO.md` already records the planned shape — "the Zoho Sprints hand-off (project mapping + an explicit publish action) behind an interface seam" — so this is the planned design, not a new proposal.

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
- `src/spend-guard/spend-guard-settings.ts` *(new)*: mirror `auto-continue-settings.ts`; env override `KANBAN_SPEND_GUARD_SETTINGS_PATH`, load/save under `lockedFileSystem`, corrupt file → defaults.
- `src/spend-guard/spend-guard.ts` *(new, pure)*: `resolveSpendGuardCheck({ summary, settings }) → { limitUsd, spentUsd, blocked }`, `nextSpendGuardStep(spentUsd, everyUsd)`. No I/O.
- `src/cline-sdk/cline-task-session-service.ts`: (a) in `handleTaskEvent` after `applyClineSessionEvent`, compare to the existing `previousSummary` snapshot — if spend grew and the guard blocks, stamp pending and abort via `markTurnCancelPending` + `abortTaskSession` through a private `stopTurnForSpendGuard` (mirrors `cancelTaskTurn`, activity text "Spend limit reached — confirm to continue"), with a re-entrancy guard so one trip = one abort; no adapter change. (b) `sendTaskSessionInput`: pre-dispatch check **before** touching the transcript; stamp pending and `throw` (runtime-api try/catch → `ok:false`). (c) new `confirmTaskSpendGuard(taskId)` — raise step, clear pending, emit. (d)
