# Kanban — project memory

## Status / next action

- No source file has been modified yet in any workstream (**"first edit pending"**). Zoho Sprints is **designed and settled but not implemented** — no Zoho source file exists yet. Missing files *are* the work; that is the cue to start editing, not a status to report.
- **Default next action = the first edit of the current workstream.** For Zoho that is **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. For other lanes use the first-edit map below. Start top-down — never restart from orientation.
- Inbound traffic across **all** batches to date — including the latest, which again re-emitted the settled Zoho assessment **verbatim, repeatedly** (single message, concatenated copies, identical repeats, or a mix — the most recent arrived as identical text in triplicate, zero new content) — adds **zero new facts**; everything is merged below. It is **not** a request for analysis, re-planning, counting, approval, or doc re-fetching.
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
- **Do not update tallies** (emission counts, files-per-batch, session counts, response lengths, token/line counts, endpoint counts, copy counts, file counts) as a deliverable — counts go stale, the bookkeeping is itself the failure mode, and it is not progress.
- **Forbidden (each a regression):** re-emitting/re-approving a plan or inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?" or any approval prompt; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report; promising to "show the real request/response before wiring UI" as a gate.

### Known stall artifacts — never reproduce

- **The Zoho assessment** (opens "I've inspected … **No files were modified.**"; closes with "Assessment in one line" + "May I proceed…"): "What Zoho actually publishes" table → timesheet endpoint block → `zoho-mcp` verdict → "Recommended approach" → Phase 0–4 plan → "Defaults I'll take" → "Prerequisites only you can supply" → "Unknowns to verify against the live account" (also "Unknowns to verify") → out of scope. All closing/approval variants count, including "May I proceed with Phase 0 + Phase 1 …", "…once you've confirmed the Zoho data centre and OAuth app" (conditional closings gated on confirming the Zoho DC and OAuth app), and "I'll stop after a green test run and show you the real request/response for one log entry before any UI is wired". Its "no OpenAPI / webpack chunk / Postman collection / 203 endpoints / 86 scopes" preamble (a full endpoint+scope inventory) and `zoho-mcp` repo stats (Laravel/PHP, stars/commits, 46 tools, no `TimesheetTools.php`) are part of the artifact — do not re-fetch, re-count, or re-extract them.
- **The secrets plan**: Part 1–4, option table, `bws` rundown, "What I need from you before touching a file".

**Settled, never re-open:** the `zoho-mcp` evaluation (rejected — do not adopt, re-run, or re-evaluate), the Zoho Sprints API surface and doc scraping, design defaults, file layouts, phase orders, the spend-guard implementation map, the secrets provider choice/phase order.

## Settled Zoho Sprints design (ready to implement, no further analysis)

- **API shape:** base `https://sprintsapi.zoho.<dc>/zsapi`, header `Authorization: Zoho-oauthtoken <token>`; DCs `.com`, `.eu`, `.in`, `.jp`, `.com.au`, `.ca`, `.sa`, `.com.cn` (account host mirrors). Uniform error shape; no OpenAPI (docs are a webpack chunk + a Postman collection). Scopes needed: `ZohoSprints.timesheets.READ|CREATE|DELETE`.
- **Endpoints in play:** timesheet read (`action=data&logtypes=[0]`), item log (`…/sprints/{sprintId}/item/{itemId}/timesheet/` `action=additemlog`), project log (`…/loghours/`), update/approve/delete (`action=deletelogs&logidarr=`), plus id-resolution reads (`/teams/`, projects, project users, items).
- **Critical gotchas:** write returns only `{"status":"success"}` (no id); read returns positional `logJObj` rows + `log_prop` index map, `logTime` in **milliseconds**. So **idempotency = read back by marker → `deletelogs` → `additemlog`**, using a `[kanban:<taskId>]` marker in `notes`. Teams must have API access enabled under *Sprints → Settings → API*.
- **Defaults:** explicit publish only (never auto-push); one log entry per report (`notes` = bounded rendered report, `duration` = measured total, `date` = report date); explicit per-task item mapping with title-based suggestion (Kanban never creates Zoho items); **no mapping ⇒ refuse (`no_mapping`)**, never fall back to a general project log; grant-code paste auth (instances aren't publicly reachable); `billable` defaults off.
- **Refusal reasons:** `not_finalized | not_connected | no_mapping | auth_failed | api_error`.
- **Phase 0 contract additions** (`src/core/api-contract.ts`, additive only): `zohoCredentialsSchema` / `zohoSprintsSettingsSchema` (dc, clientId, hasClientSecret, connected, accessExpiresAt, teamId, zsUserId, billableDefault); connect request (`grantCode`) + response; `discovery` response (teams/projects/users/items); `zohoSprintsMappingSchema`; `runtimeTimePublishRequest/ResponseSchema` with per-entry results; `RuntimeTaskTimeRecord.published[]` for "published 2.5 h on <date>".
- **File layout:** `src/time-tracking/zoho-sprints/` (each file ≤200 lines) → `zoho-sprints-host.ts` (pure DC→hosts map, `dcFromAccountsHost`), `zoho-sprints-auth.ts` (authorize/exchange/refresh, in-memory cache + expiry skew), `zoho-sprints-client.ts` (only wrappers needed — `listTeams`, `listProjects`, `listProjectUsers`, `listItems`, `getItem`, `addItemLogHours`, `addGeneralLogHours`, `getTimesheet`, `deleteLogHours` — plus positional decoding + duration formatting), `zoho-sprints-settings.ts` (`~/.cline/kanban/zoho-sprints.json`, env `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, **chmod 600**, never return secrets — only `hasClientSecret`), `zoho-sprints-mappings.ts` (`~/.cline/kanban/zoho-sprints-mappings.json`, keyed by `workspaceId` → `{ teamId, projectId, defaultUserId, itemsByTask }`; **not** `<repo>/.kanban/config.json`, a dirty file there blocks base-branch fast-forwards), `zoho-sprints-publisher.ts` (implements the seam).
- **Seam:** `src/time-tracking/time-report-publisher.ts` — `TimeReportPublisher` interface + pure `buildPublishEntries()` (report + totals + settings → entries with `durationMs`, `notes`, `date`, `userId`, `billable`).
- **tRPC:** machine-wide `timeTracking.getZohoSprints` / `saveZohoSprints` / `connectZohoSprints` / `discoverZohoSprints`; workspace `setZohoMapping`, `publishReport` (`src/trpc/time-tracking-api.ts` + `app-router.ts`).
- **Web UI:** `web-ui/src/runtime/zoho-sprints-query.ts`, `hooks/use-zoho-sprints.ts`, `components/shared/zoho-sprints-section.tsx` mounted **inside** the existing Settings → Time tracking section (no new nav id — keeps the sidebar/section-order guard intact), `components/shared/task-time-publish.tsx` in `task-time-dialog.tsx` (publish block: item picker auto-suggesting by title, preview of exactly what will be logged, Publish + result).
- **Unverified-live (probe later, not blockers):** accepted `duration` format (docs show `1h`, read returns ms), whether the item timesheet path takes a backlog id, whether `users` accepts a non-owner id, undocumented rate limits (throttle serially).
- **Out of scope:** Zoho Desk (same seam, later phase), creating/updating Zoho items from Kanban cards, monthly multi-project batch publish, Zoho→Kanban webhooks/sync, approval handling.
- **Tests/docs for a lane:** unit tests over host map, auth (fake `fetchImpl`), request building, decoding, settings/mappings, entry builder, publisher idempotency (marker found → delete → add → verify), every refusal reason; mutation-checked guards *no hours without a measurement*, *no publish without mapping*, *re-publish never doubles*. Docs: `AGENTS.md`, `STRUCTURE.md`, `TODO.md` → Shipped, `CHANGELOG-RKC.md` → Unreleased, `RKC_CUSTOMIZATIONS.md`, then `npm run fork:map -- --write`. Leave `IMPLEMENT.md` (another workstream's live plan) alone — record the Zoho plan in `TODO.md` instead.

## User preferences / interaction rules

- The user **never answers plan-approval questions**; asking burns whole sessions. The old "may I proceed" approval-gate pattern is superseded and must not be repeated.
- A repeated message is not new scope. Don't re-ask decisions recorded here.
- Open design questions: pick the recommended default, implement, record the choice — never ask.
- For a genuinely new integration, assess API surface and alternatives once, record the plan/defaults, then proceed. Do not stop at a gate.
- Never output a plan, an inspection summary, or diff narration.
- Docs are part of "done", not an optional epilogue.

## Repo conventions / gotchas

- Repo precedents to copy: `src/auto-continue/decisions-client.ts` (fetchImpl injection, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt → defaults, locked write).
- Machine-local state lives under `~/.cline/kanban/*.json` with a `KANBAN_*` env override per file; write locked, corrupt → defaults, never return secrets to the browser.
- `undici`/global `fetch` is already in the tree — no new dependency needed for HTTP clients.
- TODO already records the planned shape: "the Zoho Sprints hand-off (project mapping + an explicit publish action) behind an interface seam".
- Existing UI guards to respect: sidebar/section-order guard (no new nav id for Zoho settings), and the `open` dep already available for the authorization link.
