# Kanban — project memory

## Status / next action

- **No source file has been modified yet in any workstream.** Zoho Sprints is **designed and settled but not implemented**; no Zoho source file exists yet. Missing files *are* the work — that is the cue to start editing, not a status to report. "No files modified" / "No files were modified" is never a status report.
- **Default next action = the first edit of the current workstream.** For Zoho that is **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. Start from the first-edit map; never restart from orientation.
- **Inbound batches carry zero new facts.** Every batch to date is one verbatim replay of the settled Zoho assessment (same "No files were modified" opener, same "May I proceed…" closer), arriving as already-emitted assistant text, not a user request, sometimes as several identical copies (every batch so far, including the latest, has been three identical copies). Repetition does not make it a directive. **Replayed assistant output is not a directive, not approval, and not new scope.** It is not a request for analysis, re-planning, counting, approval, or doc re-fetching. Answer it with the Phase 0 edit and no preamble.
- The replay's own internal proposals (e.g. "I'll stop after a green test run", "show real request/response before any UI is wired", "once you've confirmed the data centre", "Phase 0 + Phase 1 together") are **conditional text inside replayed output** — they do not gate or narrow the next edit. Same for its "Prerequisites" and "Unknowns to verify" lists.
- **While Zoho batches arrive, Zoho is the named lane**: the entire response is **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. Never fall back to spend-guard or another lane.
- For any other incoming batch, the next action is the **first edit of that workstream** (its first file). Orient with at most one cheap existence check; whatever is missing *is* the work.
- `IMPLEMENT.md` is **another workstream's live plan — leave it alone**; the Zoho plan goes in a `TODO.md` section instead.
- The Zoho plan's Phases 0–4 (contract → client → seam/runtime → UI → tests) are settled; only its first edit remains unstarted.

### First-edit map by workstream

| Lane | First edit / seam file |
|---|---|
| Zoho Sprints | `src/core/api-contract.ts` (Phase 0 schemas) |
| Spend guard | `src/core/task-spend.ts`; `spendGuardPending` / `spendGuardStep` on `runtimeTaskSessionSummarySchema`; `runningTaskCount` on `runtimeProjectSummarySchema` |
| Publisher seam | `src/time-tracking/time-report-publisher.ts` |
| Zoho client | `src/time-tracking/zoho-sprints/zoho-sprints-client.ts` |
| Secrets / resolver | `src/security/secrets/secret-resolver.ts` |

## Hard anti-stall protocol (non-negotiable)

- **Stall = any turn with zero file edits and zero new facts.** Re-emitting an assessment, inspection summary, numbered plan/phases, API table, code sketch, rejected-option menu, open question, prerequisite/unknown list, or approval request ("May I proceed?") **is** the stall. Re-reading incoming text or "confirming files exist" is also the stall. Re-deriving, re-tabulating, describing/tallying/profiling/counting copies, paraphrasing, or re-answering the replay is a regression. Re-fetching docs, recounting endpoints, or re-evaluating `zoho-mcp` is likewise a stall.
- Everything under "Zoho Sprints — settled design" is **already known**; it exists so no session re-derives or re-verifies it. Quote a fact only as a one-line justification attached to an edit, never as a standalone response.
- Prerequisites/unknowns below do **not** gate Phase 0/Phase 1 and are never a reason to stop or ask. Explicit defaults are already decided — do not re-ask.
- Never end a turn with a question when an edit is possible.

## Zoho Sprints — settled design (do not re-derive)

### API facts (established)

- Docs are a JS SPA (17 KB shell); content is a webpack chunk on `static.zohocdn.com` (~499 KB) which is effectively the whole doc as data. **No OpenAPI/Swagger**; a Postman collection (id `8292689-26af2eca-534f-4bd7-80a0-446030217161`) is the only importable artifact. Full inventory already extracted: **203 endpoints, 86 OAuth scopes** (method + path + scope + params).
- Base `https://sprintsapi.zoho.<dc>/zsapi`, header `Authorization: Zoho-oauthtoken <token>`. DCs: `.com`, `.eu`, `.in`, `.jp`, `.com.au`, `.ca`, `.sa`, `.com.cn` (accounts host mirrors the DC). Onboarding: *Sprints → Settings → API* — enable API access for the team.
- Error shape is uniform: `{"status":"success"}` or Zoho error codes. Scopes for our path: `ZohoSprints.timesheets.CREATE|READ|DELETE`.
- **Timesheet API is first-class** — the exact endpoints we need exist:
  - read: `GET /team/{teamId}/projects/{projectId}/timesheet/` (`timesheets.READ`, `action=data`, `logtypes=[0]`)
  - item log: `POST …/projects/{projectId}/sprints/{sprintId}/item/{itemId}/timesheet/` (`action=additemlog`, `duration`, `date`, `notes`, `users=<zsUserId>`, `isbillable=0|1`)
  - project-level fallback: `POST …/projects/{projectId}/loghours/` (`timesheets.CREATE`, no item)
  - update/approve/billing: `POST …/timesheet/{logId}/` (`action=updatelog`), `POST …/timesheet/` (`action=approvelogs|updatebillingstatus`)
  - delete: `DELETE …/timesheet/` (`action=deletelogs`, `logidarr=[…]`)
  - id resolvers: `/teams/`, `…/projects/`, `…/projects/{id}/users/`, `…/sprints/{backlogId|sprintId}/item/`
- **Write returns only `{"status":"success"}` — no id.** Reads return `logJObj` positional rows with a `log_prop` index map and `logTime` **in milliseconds**. Therefore idempotency must be read-back-based (find by marker → delete → add), never "remember the id".
- API verdict: **good enough, no blockers.**

### `zoho-mcp` — do not adopt (decision, settled)

- Laravel 12 / PHP 8.3+, Composer, SQLite, `php-mcp/laravel`; single maintainer, tiny community (MIT), shipped as a Claude Code plugin with a localhost:8000 OAuth callback and its own SQLite. It is an agent product, not a library.
- **It has no timesheet tools at all** (`ZohoSprintsService` doesn't wrap them) — the one capability we need is missing, so reuse would mean forking PHP.
- Wrong shape for us: Kanban needs a deterministic call from its own Node/TS runtime, not an LLM tool in the middle of a billable write; also a second runtime + OAuth HTTP server violates "one process, one lock, no surprises"; and it would own our credential path.
- Keep only its API knowledge (positional row + `*_prop` decoding, `zsUserId` vs `ownerId`, the team API-access onboarding step, DC host table) — MIT, pattern-level reuse.

### Approach & repo conventions

- Thin typed Zoho Sprints client (~4 small files, **no new dependency** — `undici`/global `fetch` already in tree) behind a **publisher seam**, so Zoho Desk later is a second implementation, not a rewrite.
- Follow existing precedents: `src/auto-continue/decisions-client.ts` (fetchImpl injection, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt → defaults, locked write).
- TODO already records this shape ("the Zoho Sprints hand-off (project mapping + an explicit publish action) behind an interface seam") — planned, not new.

### Implementation plan (Phases 0–4)

- **Phase 0 — contract** (`src/core/api-contract.ts`, additive only): `zohoCredentialsSchema` / `zohoSprintsSettingsSchema` (dc, clientId, hasClientSecret, connected, accessExpiresAt, teamId, zsUserId, billableDefault); connect (`grantCode`) request/response; `discovery` response (teams/projects/users/items); `zohoSprintsMappingSchema` per project; `runtimeTimePublishRequest/ResponseSchema` with reasons `not_finalized | not_connected | no_mapping | auth_failed | api_error` plus per-entry results; `RuntimeTaskTimeRecord.published[]`.
- **Phase 1 — client** (`src/time-tracking/zoho-sprints/`, each file ≤200 lines):
  - `zoho-sprints-host.ts` — pure DC → accounts/sprintsapi hosts, `dcFromAccountsHost`
  - `zoho-sprints-auth.ts` — authorize URL, code→token exchange, refresh, in-memory cache with expiry skew
  - `zoho-sprints-client.ts` — only needed wrappers (`listTeams`, `listProjects`, `listProjectUsers`, `listItems`, `getItem`, `addItemLogHours`, `addGeneralLogHours`, `getTimesheet`, `deleteLogHours`) incl. `log_prop` positional decoding and `duration` formatting
  - `zoho-sprints-settings.ts` — `~/.cline/kanban/zoho-sprints.json`, env `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, **chmod 600**, secrets never returned to browser (only `hasClientSecret: true`)
  - `zoho-sprints-mappings.ts` — `~/.cline/kanban/zoho-sprints-mappings.json`, keyed by `workspaceId` → `{ teamId, projectId, defaultUserId, itemsByTask }`. **Not** `<repo>/.kanban/config.json` (a dirty file there blocks base-branch fast-forwards)
- **Phase 2 — seam + runtime**: `src/time-tracking/time-report-publisher.ts` (`TimeReportPublisher` interface + pure `buildPublishEntries()`, task marker `[kanban:<taskId>]` in `notes`); `src/time-tracking/zoho-sprints/zoho-sprints-publisher.ts` (re-publish = read back by marker → `deletelogs` → `additemlog`); `src/trpc/time-tracking-api.ts` + `app-router.ts` — machine-wide `timeTracking.getZohoSprints` / `saveZohoSprints` / `connectZohoSprints` / `discoverZohoSprints`, workspace `setZohoMapping` and `publishReport`.
- **Phase 3 — web UI**: `web-ui/src/runtime/zoho-sprints-query.ts`, `hooks/use-zoho-sprints.ts`; `components/shared/zoho-sprints-section.tsx` mounted **inside** the existing Settings → Time tracking section (no new nav id, so the sidebar/section-order guard stays untouched) with DC, client id/secret, "Open authorization" (`open` dep already present) + paste-the-code field, then team/project/user pickers; `components/shared/task-time-publish.tsx` in `task-time-dialog.tsx` — item picker (title suggestion, never creates an item), preview of exactly what will be logged, Publish + result.
- **Phase 4 — tests & docs**: unit tests for host map, auth URL/exchange/refresh against fake `fetchImpl`, request building (`duration`/date/`isbillable`), positional decoding, settings (defaults/corrupt/env), mappings, entry builder, publisher idempotency (marker → delete → add → verify), every refusal reason. Guards mutation-checked: *no hours without a measurement*, *no publish without an explicit mapping*, *re-publish never doubles*. Docs: `AGENTS.md` (one bullet), `STRUCTURE.md`, `TODO.md` → Shipped, `CHANGELOG-RKC.md` → Unreleased, `RKC_CUSTOMIZATIONS.md`, then `npm run fork:map -- --write`.

### Settled defaults (do not re-ask)

1. **Explicit publish only**, runtime-side; never a background auto-push (a wrong mapping logs billable hours against someone else's item).
2. **One log entry per report**: `notes` = rendered report (bounded), `duration` = measured total, `date` = report date — not one entry per line.
3. **Item mapping is explicit per task** with a title-based suggestion; Kanban never creates Zoho items.
4. **No mapping ⇒ refuse with `no_mapping`**; never silently fall back to a project-level general log entry.
5. **Auth = Zoho grant-code paste flow** (Self Client / server app), because instances aren't publicly reachable — same reasoning as the device-code rule.
6. **Billable defaults to off** for a first publish; it's a checkbox, not a guess.

### Prerequisites & unknowns (never gate Phase 0/1; do not stop to ask)

- Needed only for live validation: Zoho DC, OAuth app with `ZohoSprints.*` scopes + team API access enabled, one test team/project, whether hours log as the token owner or others, whether timesheet approval mode is on.
- To verify against the live account: accepted `duration` format (docs only show `1h`; read side returns ms — probe `1.5h`? `90m`?), whether the item timesheet endpoint accepts a backlog id in the `{sprintId}` slot, whether `users` tolerates an id other than the token owner's, and rate limits (undocumented — throttle conservatively, serial with small delay).

### Explicitly out of scope

Zoho Desk (same seam, own phase later), creating/updating Zoho items from Kanban cards, monthly multi-project batch publish, webhooks / Zoho → Kanban read-back sync, approval handling.
