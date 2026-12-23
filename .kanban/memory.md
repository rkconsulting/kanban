# Kanban — project memory

## Status / next action

- **No source file has been modified in any workstream yet.** Every lane sits at "first edit pending" — the first edit is pending everywhere.
- Every batch arriving so far is the settled Zoho assessment re-emitted **byte-identically, repeatedly (many times, still ongoing)** — as a single message, several concatenated copies, or any concatenation/mix of them. Full shape: "#1 What Zoho actually publishes" table → Timesheet endpoints block → `zoho-mcp` verdict → "Recommended approach" → Phase 0–4 plan → "Defaults I'll take" → "Prerequisites only you can supply" → "Unknowns to verify against the live account" → out of scope → "Assessment in one line" → "May I proceed…", including all closing variants: "May I proceed with Phase 0 + Phase 1…", "…once you've confirmed the Zoho data centre and OAuth app", and "I'll stop after a green test run and show you the real request/response for one log entry before any UI is wired". It carries **zero new facts**; every claim in it is already merged below. It is **not** a request for analysis, re-planning, or approval. Re-deriving, re-tabulating, counting recurrences, paraphrasing, or re-answering it is a regression.
- **While Zoho batches are what arrive, Zoho is the named lane** and the whole response to such a batch is the first edit: Phase 0 — the additive Zoho schemas in `src/core/api-contract.ts`. Do not restart at the spend-guard lane while Zoho batches arrive.
- For any other incoming batch, the next action is the **first edit of the current workstream** (order below), using the lane pointer recorded there. Orient with at most one cheap existence check; whatever is missing *is* the work.

## Hard anti-stall protocol (non-negotiable)

- **Stall = any turn with zero file edits and zero new facts.** Re-emitting an assessment, inspection summary, numbered plan/phases, API table, code sketch, rejected-option menu, open question, prerequisite/unknown list, or "May I proceed?" **is** the stall. Re-reading incoming text, "confirming files exist", or "confirming the shape" is also the stall.
- **First action every turn must be a tool call that edits a file.** No prose before it. Never end a turn with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edit = stalled; the only recovery from a stall is an edit.
- A repeated plan is **not** approval. A repeated user message is **not** new scope. Replayed prior-agent output is **not** new information. Identical re-emissions contain no new facts — answer with an edit.
- **Pick the recommended default and implement.** Option menus are the stall. Record choices in code/docs, never as questions. Prerequisites/unknowns (live Zoho account/DC/OAuth app, Bitwarden machine account, sandbox choice) are **not** blockers — code against recorded defaults, probe later.
- **Orient with at most one cheap existence check**, only for the current workstream's first file: does `src/core/task-spend.ts` exist; does `runtimeTaskSessionSummarySchema` have `spendGuardPending`/`spendGuardStep`; does `runtimeProjectSummarySchema` have `runningTaskCount`; does `src/time-tracking/time-report-publisher.ts` exist; does `src/time-tracking/zoho-sprints/zoho-sprints-host.ts` exist; does `src/security/secrets/secret-resolver.ts` exist. Whatever is missing is the work — continue top-down, never restart at the top of a map.
- **Do not update tallies** (emission counts, files-per-batch, session counts, response lengths) — counts go stale and the bookkeeping is itself the failure mode.
- **Forbidden (each a regression):** re-emitting/re-approving a plan or inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?"; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report; promising to "show the real request/response before wiring UI" as a gate.

### Known stall artifacts — never reproduce

- *Zoho assessment*: "#1 What Zoho actually publishes" / endpoint-inventory table → timesheet endpoint block → `zoho-mcp` verdict → "Recommended approach" → Phase 0–4 plan → "Defaults I'll take" → "Prerequisites only you can supply" → "Unknowns to verify against the live account" → out of scope → "Assessment in one line" → "May I proceed" and its variants (including "May I proceed with Phase 0 + Phase 1…", "…once you've confirmed the Zoho data centre and OAuth app", and "I'll stop after a green test run and show you the real request/response for one log entry before any UI is wired"). Emitted byte-identically repeatedly (many times) with **zero files touched**; every claim is merged below — re-deriving, re-tabulating, or paraphrasing any part of it is a regression.
- *Secrets plan*: Part 1–4, option table, `bws` rundown, "What I need from you before touching a file", "Nothing has been modified…".
- **Settled, never re-open:** the `zoho-mcp` evaluation (rejected — do not adopt, do not re-run, do not re-evaluate), the Zoho Sprints API surface, the design defaults, the file layouts, the phase orders, the spend-guard implementation map, the secrets provider choice/phase order.

## User preferences / interaction rules

- The user **never answers plan-approval questions**; asking burns whole sessions.
- A repeated message is not new scope. Don't re-ask decisions recorded here.
- Open design questions: pick the recommended default, implement, record the choice — never as a question.
- Never output a plan, an inspection summary, or diff narration.
- Docs are part of "done", not an optional epilogue.

## Repo rules / fork conventions

- Keep changes **O(1) in card count**; no per-card fetches, no board reads on the hot path.
- Test rule: **mutation-check new guards** (revert each once, watch it fail, restore) before claiming done.
- Docs on completion: `AGENTS.md`, `STRUCTURE.md`, `TODO.md` (→ Shipped, or a new section for a fresh plan), `CHANGELOG-RKC.md` (→ Unreleased), plus `RKC_CUSTOMIZATIONS.md` then `npm run fork:map -- --write` when machine-local state/seams change. **`IMPLEMENT.md` is another workstream's live plan — never touch it**; new plans go in a `TODO.md` section.
- Never put machine-local config in `<repo>/.kanban/config.json` — a dirty file there blocks base-branch fast-forwards. Machine-local state lives under `~/.cline/kanban/` instead.
- Precedent files to imitate for new HTTP clients/settings: `src/auto-continue/decisions-client.ts` (injected `fetchImpl`, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt → defaults, locked write).
- No new dependency needed: global `fetch`/`undici` and the `open` package are already in the tree.
- Real-browser verification uses Chrome: `chromium.launch({ channel: "chrome" })`. Worktree UI check: `npm run web:dev` (UI 4173, runtime 3484).
- `TODO.md` already records the planned Zoho shape — "the Zoho Sprints hand-off (project mapping + an explicit publish action) behind an interface seam" — so it is the planned design, not a new proposal.
- Settings UI guard: new sections mount **inside** existing Settings sections, never as a new nav id (keeps the sidebar/section-order guard untouched).

## Order of work / workstreams

1. **Spend guard** → 2. **A** (per-project spinners) → 3. **B** (scroll-to-bottom) → 4. **Zoho time publishing**. Secrets is a separate lane. A/B/Zoho may go first only if the user names it (arriving Zoho batches count as naming it, and while they arrive Zoho is the active lane).

**First edit per workstream:**
- **Spend guard:** contract additions (`spendGuardPending`/`spendGuardStep` on `runtimeTaskSessionSummarySchema`, `runningTaskCount` on `runtimeProjectSummarySchema`) → `src/core/task-spend.ts` → `src/spend-guard/*`.
- **Zoho:** additive contract in `src/core/api-contract.ts` → `zoho-sprints-host.ts` → `zoho-sprints-auth.ts` → `zoho-sprints-client.ts` → settings → mappings → seam/publisher → tRPC → UI → tests → docs.
- **Secrets:** `src/security/secrets/secret-redaction.ts` + wire into `cline-log-serializer.ts` (Phase 0) → `secret-names.ts` → `secret-provider.ts` → `secret-resolver.ts` → env/file providers → `secret-settings.ts` → `session-secret-env.ts` (Phase 2, load-bearing) → Bitwarden/keychain adapters → consumers → tRPC/UI → docs.

## Zoho Sprints time publishing (settled design — implement it)

### API facts

- Base `https://sprintsapi.zoho.<dc>/zsapi`, header `Authorization: Zoho-oauthtoken <token>`. DCs: `.com .eu .in .jp .com.au .ca .sa .com.cn`; accounts host mirrors the DC. Uniform response/error shape (`{"status":"success"}` / Zoho error codes).
- Docs are a JS SPA (17 KB shell + one ~499 KB webpack chunk) — **no OpenAPI/Swagger**; the only importable artifact is a Postman collection (`8292689-26af2eca-534f-4bd7-80a0-446030217161`). Recovered inventory: 203 endpoints, 86 scopes.
- Scopes for our path: `ZohoSprints.timesheets.CREATE|READ|UPDATE|DELETE`.
- Auth is standard OAuth2 with per-resource scopes; no blockers on the API itself. Onboarding step that matters: enable API access for the team (Sprints → Settings → API).
- `zoho-mcp` (Laravel/PHP, MIT, single maintainer) was evaluated and **rejected**: no timesheet tools at all, wrong shape (LLM-facing agent in the middle of a billing write), extra runtime (PHP + SQLite + OAuth callback server), credentials owned by a young single-author project. Reuse only its API knowledge (positional-row/`*_prop` decoding, `zsUserId` vs `ownerId`).

### Timesheet endpoints

- Read: `GET /team/{teamId}/projects/{projectId}/timesheet/?action=data&index=1&range=10&listviewtype=1&logtypes=[0]`.
- Write (item): `POST …/sprints/{sprintId}/item/{itemId}/timesheet/` with `action=additemlog`, `duration`, `date` (ISO+offset), `notes`, `users=<zsUserId>`, `isbillable=0|1`; project-level variant `POST …/loghours/`.
- Update/delete/approve: `POST …/timesheet/{logId}/` `action=updatelog`, `action=approvelogs|updatebillingstatus`; `DELETE …/timesheet/` `action=deletelogs&logidarr=[…]`.
- Id resolution reads: `/teams/`, `…/projects/`, `…/projects/{id}/users/`, `…/sprints/{backlogId|sprintId}/item/`.
- **Write returns only `{"status":"success"}` — no id.** Read returns `logJObj` positional rows with a `log_prop` index map and `logTime` in **milliseconds**. So idempotency must be read-back-based, never "remember the id you created".
- Unverified against a live account (probe later, don't block): accepted `duration` format (`1h` shown in docs; `1.5h`/`90m` unknown); whether the item-timesheet path accepts a backlog id; whether `users` tolerates a non-owner id; rate limits (throttle serially and conservatively).

### Phase 0 — contract (current first edit)

Add, additively and optional-only, to `src/core/api-contract.ts`:
- `zohoSprintsSettingsSchema` / `zohoCredentialsSchema` (the Zoho credentials-settings view): `dc`, `clientId`, `hasClientSecret`, `connected`, `accessExpiresAt`, `teamId`, `zsUserId`, `billableDefault`.
- Connect request (`grantCode`) + response; `discovery` response (teams / projects / users / items).
- `zohoSprintsMappingSchema` (per project); `runtimeTimePublishRequest/ResponseSchema` with per-outcome reason: `not_finalized | not_connected | no_mapping | auth_failed | api_error`, plus per-entry results.
- `RuntimeTaskTimeRecord.published[]` so the dialog can show "published 2.5 h on <date>".

### Phase 1 — client (`src/time-tracking/zoho-sprints/`, each file ≤200 lines)

- `zoho-sprints-host.ts` — pure DC → accounts/sprintsapi hosts, `dcFromAccountsHost`.
- `zoho-sprints-auth.ts` — authorize URL, code→token exchange, refresh, in-memory cache with expiry skew.
- `zoho-sprints-client.ts` — only needed wrappers (`listTeams`, `listProjects`, `listProjectUsers`, `listItems`, `getItem`, `addItemLogHours`, `addGeneralLogHours`, `getTimesheet`, `deleteLogHours`), incl. `log_prop` positional decoding and `duration` formatting.
- `zoho-sprints-settings.ts` — `~/.cline/kanban/zoho-sprints.json`, `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, **chmod 600**, secrets never returned to the browser (only `hasClientSecret: true`).
- `zoho-sprints-mappings.ts` — `~/.cline/kanban/zoho-sprints-mappings.json`, keyed by `workspaceId` → `{ teamId, projectId, defaultUserId, itemsByTask }`. **Not** `<repo>/.kanban/config.json` (a dirty file there blocks base-branch fast-forwards).

### Phase 2 — seam + runtime

- `src/time-tracking/time-report-publisher.ts` — `TimeReportPublisher` interface + pure `buildPublishEntries()`: report + totals + settings → entries (`durationMs`, `notes`, `date`, `userId`, `billable`), with marker `[kanban:<taskId>]` in `notes`.
- `src/time-tracking/zoho-sprints/zoho-sprints-publisher.ts` — implements it; **re-publish = read back by marker → `deletelogs` → `additemlog`** (only honest idempotency, since create returns no id).
- `src/trpc/time-tracking-api.ts` + `app-router.ts`: machine-wide `timeTracking.getZohoSprints` / `saveZohoSprints` / `connectZohoSprints` / `discoverZohoSprints`; workspace `timeTracking.setZohoMapping` and `timeTracking.publishReport`.

### Phase 3 — web UI

- `web-ui/src/runtime/zoho-sprints-query.ts`, `hooks/use-zoho-sprints.ts`.
- `components/shared/zoho-sprints-section.tsx` — mounted **inside** Settings → Time tracking (no new nav id): DC, client id/secret, "Open authorization" (`open` dep present) + paste-the-code field, then team/project/user pickers.
- `components/shared/task-time-publish.tsx` — publish block in `task-time-dialog.tsx`: item picker (suggests by title, never creates an item), preview of exactly what will be logged, Publish + result.

### Phase 4 — tests and docs

- Unit tests: host map, auth URL/exchange/refresh against fake `fetchImpl`, request building (`duration`/date/`isbillable`), positional decoding, settings (defaults/corrupt/env), mappings, entry builder, publisher idempotency (marker found → delete → add → verify), every refusal reason.
- Mutation-checked guards: *no hours without a measurement*, *no publish without an explicit mapping*, *re-publish never doubles*.
- Docs per repo rules (`IMPLEMENT.md` untouched).

### Design defaults (decided — never re-ask)

1. **Explicit publish only**, runtime-side; never a background auto-push (wrong mapping logs billable hours against someone else's item).
2. **One log entry per report**: `notes` = rendered report (bounded), `duration` = measured total, `date` = report date. Not one entry per line.
3. **Item mapping is explicit per task**, with a title-based suggestion; Kanban never creates Zoho items.
4. **No mapping ⇒ refuse with `no_mapping`**, never silently fall back to a project-level general log entry.
5. **Auth = grant-code paste flow** (Self Client / server app) because instances are not publicly reachable.
6. **Billable defaults off** on first publish; a checkbox, not a guess.

### Out of scope

Zoho Desk (same seam, later phase), creating/updating Zoho items from cards, monthly multi-project batch publish, Zoho→Kanban webhooks/read-back sync, approval handling.
