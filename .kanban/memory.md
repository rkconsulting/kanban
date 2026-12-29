# Kanban — project memory

## Status / next action

- **No source file has been modified yet in any workstream ("first edit pending").** Zoho Sprints is **designed and settled but not implemented** — no Zoho source file exists yet. Missing files *are* the work; that is the cue to start editing, not a status to report. "No files modified" / "No files were modified" is never a status report.
- **Default next action = the first edit of the current workstream.** For Zoho that is **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. For other lanes use the first-edit map below. Start top-down from the map — never restart from orientation.
- **All inbound batches to date — including the latest — have added zero new facts.** The latest again re-emitted the settled Zoho assessment **verbatim, repeatedly** (three identical copies in the local batch — one batch; across batches it arrives as single messages, identical repeats, concatenated copies, interleaved copies, or a mix; content is identical every time; **zero new content**). Everything is merged below; **all prior batches likewise added nothing new**. It is **not** a request for analysis, re-planning, counting, approval, or doc re-fetching.
- **While Zoho batches arrive, Zoho is the named lane**, and the entire response is the first edit: **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. Never fall back to spend-guard or another lane.
- For any other incoming batch, the next action is the **first edit of the current workstream** (its first file). Orient with at most one cheap existence check; whatever is missing *is* the work.

### First-edit map by workstream

| Lane | First edit / seam file |
|---|---|
| Zoho Sprints | `src/core/api-contract.ts` (Phase 0 schemas) |
| Spend guard | `src/core/task-spend.ts`; `spendGuardPending` / `spendGuardStep` on `runtimeTaskSessionSummarySchema`; `runningTaskCount` on `runtimeProjectSummarySchema` |
| Publisher seam | `src/time-tracking/time-report-publisher.ts` |
| Zoho client | `src/time-tracking/zoho-sprints/zoho-sprints-client.ts` |
| Secrets / resolver | `src/security/secrets/secret-resolver.ts` |

## Hard anti-stall protocol (non-negotiable)

- **Stall = any turn with zero file edits and zero new facts.** Re-emitting an assessment, inspection summary, numbered plan/phases, API table, code sketch, rejected-option menu, open question, prerequisite/unknown list, or approval request ("May I proceed?") **is** the stall. Re-reading incoming text or "confirming files exist" is also the stall. Re-deriving / re-generating, re-tabulating, describing/tallying/profiling/counting copies, paraphrasing, or re-answering the replayed assessment is a regression. Re-fetching docs, recounting endpoints, or re-evaluating `zoho-mcp` is likewise a regression.
- **First action every turn must be a tool call that edits a file.** No prose before it. Never end a turn with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edit = stalled.
- A repeated plan is **not** approval. A repeated user message is **not** new scope. Replayed prior-agent output is **not** new information.
- **Pick the recommended default and implement.** Option menus are the stall. Record choices in code/docs, never as questions. Prerequisites/unknowns (live Zoho account/DC/OAuth app, Bitwarden machine account, sandbox choice, approval mode) are **not** blockers — code against recorded defaults, probe later.
- **Orient with at most one cheap existence check**, only for the current workstream's first file (see map). Whatever is missing *is* the work — continue top-down, never restart.
- **Do not update tallies / track counts** (emission counts, files-per-batch, session counts, response lengths, token/line counts, endpoint counts, copy counts, file counts) as a deliverable — counts go stale, the bookkeeping is itself the failure mode, and it is not progress. Only report counts where they are durable design facts (e.g. the doc-inventory numbers: 203 endpoints, 86 scopes).
- **Forbidden (each a regression):** re-emitting/re-approving a plan or inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?" or any approval prompt; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report; "Defaults I'll take" / "Defaults I'll take (no question needed)" / "Prerequisites only you can supply" / "Unknowns to verify" / "Unknowns to verify against the live account"; promising to "show the real request/response before wiring UI" as a gate.

**Settled, never re-open:** the `zoho-mcp` evaluation (rejected — do not adopt, re-run, or re-evaluate), the Zoho Sprints API surface and doc scraping, design defaults, file layouts, phase orders, the spend-guard implementation map, the secrets provider choice/phase order.

### Known stall artifacts — never reproduce, re-approve, or re-extract

- **The Zoho assessment** (opens "I've inspected … **No files were modified.**"; closes with "Assessment in one line" + "May I proceed…"): "What Zoho actually publishes" table → timesheet endpoint block → `zoho-mcp` verdict → "Recommended approach" → Phase 0–4 plan → "Defaults I'll take" / "Defaults I'll take (no question needed)" → "Prerequisites only you can supply" → "Unknowns to verify against the live account" / "Unknowns to verify" → out of scope. All closing/approval variants count, incl. "May I proceed with Phase 0 + Phase 1 …", "…once you've confirmed the Zoho data centre and OAuth app", and "I'll stop after a green test run and show you the real request/response for one log entry before any UI is wired".
- Also part of the artifact, and never to be emitted, re-fetched, re-counted, or re-extracted: its "no OpenAPI / webpack chunk / Postman collection / 203 endpoints / 86 scopes" preamble (a full endpoint+scope inventory), the doc-page/webpack-chunk/Postman-collection-id details (`apiDocument.<hash>.js`, ~499 KB / ~17 KB shell, "Run in Postman" collection id), and the `zoho-mcp` repo stats (see the rejected-mcp block below: Laravel 12 / PHP 8.3+, Composer, SQLite, MIT, single maintainer, 59 commits, 4 stars, 46 tools, 25 KB `ZohoSprintsServiceTest`, no `TimesheetTools.php`).
- **The secrets plan**: Part 1–4, option table, `bws` rundown, "What I need from you before touching a file".
- The recurring replay ends with the same two moves: "**No files were modified.** Here is the assessment and the plan", then "**May I proceed** with Phase 0 + Phase 1 … I'll stop after a green test run and show you the real request/response … before any UI is wired." Both are the stall. The correct response to these batches is Phase 0's first edit, with no preamble.
- Their *conclusions* are already merged below; nothing in these artifacts is new information.

## Zoho Sprints — settled design (not yet implemented)

### API facts (durable)

- Public docs are a JS SPA; content lives in one webpack chunk. **No OpenAPI/Swagger.** The only importable artifact is a Postman collection. Extracted inventory: **203 endpoints, 86 OAuth scopes** — enough to type a client without the docs UI. Durable design facts, not a stall preamble to re-extract.
- Base `https://sprintsapi.zoho.<dc>/zsapi`, header `Authorization: Zoho-oauthtoken <token>`. DCs: `.com`, `.eu`, `.in`, `.jp`, `.com.au`, `.ca`, `.sa`, `.com.cn`; the accounts host mirrors the DC. Uniform error shape (`{"status":"success"}` vs. Zoho error codes). Teams must have API access enabled under *Sprints → Settings → API*.
- **Timesheet is first-class** (scopes `ZohoSprints.timesheets.READ|CREATE|DELETE`): read via `GET /team/{teamId}/projects/{projectId}/timesheet/` (`action=data&index=1&range=10&listviewtype=1&logtypes=[0]`); add item log via `POST …/sprints/{sprintId}/item/{itemId}/timesheet/` with `action=additemlog` + `duration`, `date` (ISO+offset), `notes`, `users` (a `zsUserId`), `isbillable`; project-level (no item) log via `POST …/loghours/`; update via `POST …/timesheet/{logId}/` `action=updatelog`; delete via `DELETE …/timesheet/` with `action=deletelogs` + `logidarr`. Bulk `approvelogs` / `updatebillingstatus` (approval/billing-status) actions also exist.
- ID-resolution reads: `/teams/`, projects, project users, and items under `/sprints/{backlogId|sprintId}/item/`.
- **Write returns only `{"status":"success"}` (no id).** The read returns `logJObj` **positional** rows decoded through a `log_prop` index map, with `logTime` in **milliseconds**. ⇒ idempotency must be **read-back based**, not "remember the id you created": read back by marker → `deletelogs` → `additemlog`, using a `[kanban:<taskId>]` marker in `notes`.
- Open (non-blocking) unknowns for live probing: accepted `duration` format (docs only show `1h`), whether the item-log path accepts a backlog id, whether `users` accepts a non-owner id, rate limits (throttle conservatively: serial + small delay).

### Rejected: `zoho-mcp` (settled — do not adopt or re-evaluate)

- Laravel/PHP Claude-Code plugin (Laravel 12 / PHP 8.3+, Composer, SQLite), MIT, single maintainer, own SQLite + localhost OAuth callback server, **no timesheet tool at all** (no `TimesheetTools.php`, not wrapped by `ZohoSprintsService` — the one capability we need), wrong shape for a deterministic billing write (agent in the middle of a billing write), second runtime, untrusted credential owner. Only three tool-level test files; the HTTP client itself is tested. Repo stats: 59 commits, 4 stars, 46 tools, 25 KB `ZohoSprintsServiceTest`.
- Keep only its API pattern knowledge: positional-row + `*_prop` decoding, `zsUserId` vs `ownerId`, the "enable API access for your team" onboarding step, the DC host table.

### Approach and precedents

- Thin typed Zoho client (~4 small files, **no new dependency** — global `fetch`/`undici` already in tree) behind a **publisher seam** so Zoho Desk later is a second implementation, not a rewrite.
- Follow repo precedents: `src/auto-continue/decisions-client.ts` (fetchImpl injection, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt → defaults, locked write).
- Matches the TODO's already-recorded shape: "the Zoho Sprints hand-off (project mapping + an explicit publish action) behind an interface seam".

### Decisions / defaults

1. **Explicit publish only**, runtime-side; never background auto-push (a wrong mapping logs billable hours against someone else's item and approvals are painful to unwind).
2. **One log entry per report**: `notes` = bounded rendered report, `duration` = measured total, `date` = report date. Not one entry per line (8 entries per task is noise in a client's view).
3. **Explicit per-task item mapping**, title-based suggestion only; **Kanban never creates Zoho items**.
4. **No mapping ⇒ refuse** with reason `no_mapping`; never silently fall back to a project-level general log.
5. **Auth = grant-code paste flow** (Self Client / server app), because our instances are not publicly reachable — same reasoning as the device-code rule.
6. **Billable defaults to off** for a first publish; it's a checkbox, not a guess.

### Implementation plan (file locations are durable)

- **Phase 0 — contract** (`src/core/api-contract.ts`, additive only): `zohoCredentialsSchema` / `zohoSprintsSettingsSchema` (dc, clientId, hasClientSecret, connected, accessExpiresAt, teamId, zsUserId, billableDefault); connect request (`grantCode`) + response; discovery response (teams/projects/users/items); `zohoSprintsMappingSchema`; `runtimeTimePublishRequest/ResponseSchema` with reasons `not_finalized | not_connected | no_mapping | auth_failed | api_error` plus per-entry results; `RuntimeTaskTimeRecord.published[]`.
- **Phase 1 — client** (`src/time-tracking/zoho-sprints/`, each file ≤200 lines): `zoho-sprints-host.ts` (DC → accounts/sprintsapi hosts, `dcFromAccountsHost`); `zoho-sprints-auth.ts` (authorize URL, code→token, refresh, cache with expiry skew); `zoho-sprints-client.ts` (only `listTeams`, `listProjects`, `listProjectUsers`, `listItems`, `getItem`, `addItemLogHours`, `addGeneralLogHours`, `getTimesheet`, `deleteLogHours`, plus `log_prop` decoding and `duration` formatting); `zoho-sprints-settings.ts` (`~/.cline/kanban/zoho-sprints.json`, `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, **chmod 600**, secrets never returned to the browser — only `hasClientSecret: true`); `zoho-sprints-mappings.ts` (`~/.cline/kanban/zoho-sprints-mappings.json`, keyed by `workspaceId` → `{ teamId, projectId, defaultUserId, itemsByTask }`; **not** `<repo>/.kanban/config.json`, where a dirty file blocks base-branch fast-forwards).
- **Phase 2 — seam + runtime**: `src/time-tracking/time-report-publisher.ts` (`TimeReportPublisher` interface + pure `buildPublishEntries()`: report + totals + settings → entries with `durationMs`, `notes`, `date`, `userId`, `billable`, and `[kanban:<taskId>]` marker); `src/time-tracking/zoho-sprints/zoho-sprints-publisher.ts` (re-publish = read back by marker → `deletelogs` → `additemlog`); `src/trpc/time-tracking-api.ts` + `app-router.ts` (machine-wide `getZohoSprints` / `saveZohoSprints` / `connectZohoSprints` / `discoverZohoSprints`; workspace `setZohoMapping` / `publishReport`).
- **Phase 3 — web UI**: `web-ui/src/runtime/zoho-sprints-query.ts`, `hooks/use-zoho-sprints.ts`; `components/shared/zoho-sprints-section.tsx` mounted **inside** Settings → Time tracking (no new nav id, so the sidebar/section-order guard stays untouched) with DC, client id/secret, "Open authorization" (`open` dep already present) + paste-the-code field, then team/project/user pickers; `components/shared/task-time-publish.tsx` in `task-time-dialog.tsx` with item picker (title-suggested, never creates), preview of exactly what will be logged, then Publish + result.
- **Phase 4 — tests and docs**: unit tests for host map, auth URL/exchange/refresh with fake `fetchImpl`, request building (`duration`/date/`isbillable`), positional decoding, settings (defaults/corrupt/env), mappings, entry builder, publisher idempotency (marker found → delete → add → verify), every refusal reason. Mutation-checked guards: *no hours without a measurement*, *no publish without an explicit mapping*, *re-publish never doubles*. Docs: `AGENTS.md` (one bullet), `STRUCTURE.md`, `TODO.md` → Shipped, `CHANGELOG-RKC.md` → Unreleased, `RKC_CUSTOMIZATIONS.md`, then `npm run fork:map -- --write`. `IMPLEMENT.md` belongs to another workstream — leave it alone; put the Zoho plan in a `TODO.md` section instead.

### Out of scope

Zoho Desk (same seam, own phase later), creating/updating Zoho items from Kanban cards, monthly multi-project batch publish, webhooks/read-back sync Zoho → Kanban, approval handling.
