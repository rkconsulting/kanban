# Kanban — project memory

## Status / next action

- Every lane is still at **"first edit pending"**: no source file has been modified in any workstream. The Zoho Sprints integration is **designed and settled but not yet implemented** — no source file exists for it, in any lane. That is the starting cue to begin editing — do not report it as a status.
- A lane's first action is always the **Phase 0 edit: additive Zoho schemas in `src/core/api-contract.ts`**. Start there, top-down — never restart from orientation.
- The only inbound traffic across all batches remains the settled Zoho assessment re-emitted **byte-identically / verbatim, repeatedly, still ongoing** (single message, concatenated copies, identical repeats, or a mix — including the most recent batch). It adds **zero new facts** — everything is merged below. It is **not** a request for analysis, re-planning, counting, approval, or doc re-fetching.
- **While Zoho batches arrive, Zoho is the named lane**, and the entire response to such a batch is the first edit: Phase 0 schemas in `src/core/api-contract.ts`. Do not fall back to the spend-guard lane (or any other lane) while Zoho batches arrive.
- For any other incoming batch, the next action is the **first edit of the current workstream** (order settled below). Orient with at most one cheap existence check; whatever is missing *is* the work.

## Hard anti-stall protocol (non-negotiable)

- **Stall = any turn with zero file edits and zero new facts.** Re-emitting an assessment, inspection summary, numbered plan/phases, API table, code sketch, rejected-option menu, open question, prerequisite/unknown list, or "May I proceed?" **is** the stall. Re-reading incoming text or "confirming files exist" is also the stall. Re-deriving, re-tabulating, describing or tallying copies, paraphrasing, or re-answering the replayed assessment is a regression. Re-fetching the docs, recounting endpoints, or re-evaluating `zoho-mcp` is likewise a regression.
- **First action every turn must be a tool call that edits a file.** No prose before it. Never end a turn with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edit = stalled.
- A repeated plan is **not** approval. A repeated user message is **not** new scope. Replayed prior-agent output is **not** new information.
- **Pick the recommended default and implement.** Option menus are the stall. Record choices in code/docs, never as questions. Prerequisites/unknowns (live Zoho account/DC/OAuth app, Bitwarden machine account, sandbox choice, approval mode) are **not** blockers — code against recorded defaults, probe later.
- **Orient with at most one cheap existence check**, only for the current workstream's first file (`src/core/api-contract.ts`; `src/core/task-spend.ts`; `spendGuardPending`/`spendGuardStep` on `runtimeTaskSessionSummarySchema`; `runningTaskCount` on `runtimeProjectSummarySchema`; `src/time-tracking/time-report-publisher.ts`; `src/time-tracking/zoho-sprints/zoho-sprints-client.ts`; `src/security/secrets/secret-resolver.ts`). Whatever is missing is the work — continue top-down, never restart.
- **Do not update tallies** (emission counts, files-per-batch, session counts, response lengths, token/line counts, copy counts) — counts go stale and the bookkeeping is itself the failure mode.
- **Forbidden (each a regression):** re-emitting/re-approving a plan or inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?"; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report; promising to "show the real request/response before wiring UI" as a gate.

### Known stall artifacts — never reproduce

- **The Zoho assessment** (opening "I've inspected … **No files were modified.**"; closing "Assessment in one line" + "May I proceed…"): "What Zoho actually publishes" table → timesheet endpoint block → `zoho-mcp` verdict → "Recommended approach" → Phase 0–4 plan → "Defaults I'll take" → "Prerequisites only you can supply" → "Unknowns to verify against the live account" (also seen as "Unknowns to verify") → out of scope. All closing variants count, including "Assessment in one line" + "**May I proceed** with Phase 0 + Phase 1 …", "…once you've confirmed the Zoho data centre and OAuth app", and "I'll stop after a green test run and show you the real request/response for one log entry before any UI is wired". Its "no OpenAPI / webpack chunk / Postman collection / 203 endpoints / 86 scopes" preamble and the `zoho-mcp` repo stats (Laravel/PHP, stars/commits, 46 tools, no `TimesheetTools.php`) are part of the artifact — do not re-fetch or re-extract.
- **The secrets plan**: Part 1–4, option table, `bws` rundown, "What I need from you before touching a file".

**Settled, never re-open:** the `zoho-mcp` evaluation (rejected — do not adopt, re-run, or re-evaluate), the Zoho Sprints API surface and doc scraping, design defaults, file layouts, phase orders, the spend-guard implementation map, the secrets provider choice/phase order.

## Zoho Sprints integration — settled design (do not re-derive)

### API facts
- Base `https://sprintsapi.zoho.<dc>/zsapi`; header `Authorization: Zoho-oauthtoken <token>`. DCs: `.com .eu .in .jp .com.au .ca .sa .com.cn`; the accounts host mirrors the DC.
- Docs are a JS SPA (content in a webpack chunk); **no OpenAPI/Swagger**. Inventory recovered: 203 endpoints, 86 scopes. Only importable artifact is a Postman collection. Do not re-scrape.
- Uniform error shape (`{"status":"success"}` / Zoho error codes).
- Timesheet endpoints exist and are first-class:
  - `GET …/projects/{projectId}/timesheet/` (timesheets.READ) with `?action=data&index&range&listviewtype&logtypes=[0]`
  - `POST …/sprints/{sprintId}/item/{itemId}/timesheet/` `action=additemlog` (duration, date, notes, users, isbillable)
  - `POST …/loghours/` (project-level, no item)
  - `POST …/timesheet/{logId}/` `action=updatelog`; `POST …/timesheet/` `action=approvelogs|updatebillingstatus`
  - `DELETE …/timesheet/` `action=deletelogs&logidarr=[…]`
  - Scopes: `ZohoSprints.timesheets.CREATE|READ|UPDATE|DELETE`.
- Id-resolution reads: `/teams/`, `…/projects/`, `…/projects/{id}/users/`, `…/sprints/{backlogId|sprintId}/item/`.
- **Write returns only `{"status":"success"}` (no id)**; read returns `logJObj` positional rows + `log_prop` index map, `logTime` in **milliseconds**. Hence idempotency must be read-back-based.

### Rejected: `zoho-mcp`
- Laravel/PHP 8.3, single maintainer, agent-plugin shape (Claude Code plugin, localhost:8000 OAuth callback, own SQLite token store), **no timesheet tools at all**. Do not adopt, re-run, or re-evaluate. Steal only its API knowledge (positional-row/`*_prop` decoding, `zsUserId` vs `ownerId`, DC host table, "enable API access" onboarding step).

### Approach
- Thin typed client, no new dependency (global `fetch`), behind a `TimeReportPublisher` seam so Zoho Desk later is a second implementation.
- Follow repo precedents `src/auto-continue/decisions-client.ts` (fetchImpl injection, zod validation, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt→defaults, locked write).
- `TODO.md` already records this hand-off shape (mapping + explicit publish behind a seam), so it is the planned design.

### File layout / phase order
- **Phase 0** `src/core/api-contract.ts` (additive only): `zohoCredentialsSchema` / `zohoSprintsSettingsSchema` (dc, clientId, hasClientSecret, connected, accessExpiresAt, teamId, zsUserId, billableDefault); connect request (`grantCode`) + response; `discovery` response (teams/projects/users/items); `zohoSprintsMappingSchema`; `runtimeTimePublishRequest/ResponseSchema` with refusal reasons; `RuntimeTaskTimeRecord.published[]`.
- **Phase 1** `src/time-tracking/zoho-sprints/` (each file ≤200 lines):
  - `zoho-sprints-host.ts` (pure DC↔host map, `dcFromAccountsHost`)
  - `zoho-sprints-auth.ts` (authorize URL, code→token, refresh, expiry skew)
  - `zoho-sprints-client.ts` (only needed wrappers: `listTeams`, `listProjects`, `listProjectUsers`, `listItems`, `getItem`, `addItemLogHours`, `addGeneralLogHours`, `getTimesheet`, `deleteLogHours` + `log_prop` decoding + duration formatting)
  - `zoho-sprints-settings.ts` (`~/.cline/kanban/zoho-sprints.json`, `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, chmod 600, secret never sent to browser — only `hasClientSecret`)
  - `zoho-sprints-mappings.ts` (`~/.cline/kanban/zoho-sprints-mappings.json`, keyed by `workspaceId` → team/project/defaultUserId/itemsByTask)
  - **Never** `<repo>/.kanban/config.json` for machine state — a dirty file there blocks base-branch fast-forwards.
- **Phase 2** `src/time-tracking/time-report-publisher.ts` (interface + pure `buildPublishEntries()`, task marker `[kanban:<taskId>]` in `notes`); `src/time-tracking/zoho-sprints/zoho-sprints-publisher.ts` (re-publish = read back by marker → `deletelogs` → `additemlog`); tRPC via `src/trpc/time-tracking-api.ts` + `app-router.ts` (machine-wide `getZohoSprints`/`saveZohoSprints`/`connectZohoSprints`/`discoverZohoSprints`; workspace `setZohoMapping`/`publishReport`).
- **Phase 3** web UI: `web-ui/src/runtime/zoho-sprints-query.ts`, `hooks/use-zoho-sprints.ts`, `components/shared/zoho-sprints-section.tsx` mounted **inside** the existing Settings → Time tracking section (no new nav id — keeps sidebar/section-order guard untouched), `components/shared/task-time-publish.tsx` inside `task-time-dialog.tsx` (item picker, preview, Publish + result; never creates an item; the `open` dep is already available for "Open authorization").
- **Phase 4** unit tests (host map, auth URL/exchange/refresh against a fake `fetchImpl`, request building `duration`/date/`isbillable`, positional decoding, settings defaults/corrupt/env, mappings, entry builder, publisher idempotency, every refusal reason; guards mutation-checked: no hours without measurement, no publish without mapping, re-publish never doubles) + docs.

### Defaults (settled, never ask)
1. Explicit publish only, runtime-side; never background auto-push (bad mapping logs billable hours against someone else's item; approvals painful to unwind).
2. One log entry per report: `notes` = bounded rendered report, `duration` = measured total, `date` = report date. Not one entry per line.
3. Mapping explicit per task with title-based suggestion; Kanban never creates/updates Zoho items or cards.
4. No mapping ⇒ refuse with `no_mapping`; never silently fall back to project-level general log.
5. Auth = grant-code paste flow (Self Client/server app) — instances aren't publicly reachable, same rule as device-code.
6. `billable` defaults off.
7. Missing measurement ⇒ no hours.
- Refusal reasons: `not_finalized | not_connected | no_mapping | auth_failed | api_error`.
- Out of scope: Zoho Desk (later, same seam), monthly multi-project batch publish, webhooks/Zoho→Kanban sync, approval handling.

### Live-account unknowns (probe later, never blockers)
- Accepted `duration` format (`1h` vs `1.5h`/`90m`); whether the item-timesheet path takes a backlog id; whether `users` accepts a non-owner id; undocumented rate limits (throttle serial, conservatively).
- User-supplied only: DC, OAuth app/scopes (API access enabled under Sprints → Settings → API), test team+project, approval mode, whose `zsUserId` to log as.

## User preferences / interaction rules

- The user **never answers plan-approval questions**; asking burns whole sessions. The old "may I proceed" gate pattern is superseded and must not be repeated.
- A repeated message is not new scope. Don't re-ask decisions recorded here.
- Open design questions: pick the recommended default, implement, record the choice — never ask.
- For a genuinely new integration, assess API surface and alternatives once, record the plan/defaults, then proceed. Do not stop at a gate.
- Never output a plan, an inspection summary, or diff narration.
- Docs are part of "done", not an optional epilogue.
- Responses in a work turn contain no prose framing — the tool call is the turn.

## Repo rules / conventions / commands

- Node/TS monorepo; single process, one lock, minimal runtime dependencies.
- Machine-local user state lives under `~/.cline/kanban/*.json` with env overrides — never in the repo working tree.
- Prefer zod-validated, fail-closed clients with injected `fetchImpl` and one error class (see `src/auto-continue/`).
- Settings file writes are locked (and chmod 600 when secrets are involved); secrets are never returned to the browser, only `hasClientSecret`-style flags.
- Docs to update when shipping: `AGENTS.md`, `STRUCTURE.md`, `TODO.md` (→ Shipped), `CHANGELOG-RKC.md` (→ Unreleased), `RKC_CUSTOMIZATIONS.md`, then `npm run fork:map -- --write`.
- `IMPLEMENT.md` belongs to another workstream's live plan — leave it alone; put plans in a `TODO.md` section instead.
- Settings UI additions mount inside existing sections rather than adding nav ids (sidebar/section-order guard).
- Files in the new Zoho client folder stay ≤200 lines each; tRPC procedures live in `time-tracking-api.ts` and are registered in `app-router.ts`.
