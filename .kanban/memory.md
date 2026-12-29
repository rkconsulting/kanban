# Kanban — project memory

## Status / next action

- **First edit is still pending in every workstream — no source file has been modified yet.** In the Zoho lane, **Phase 0 remains the pending first edit**. Zoho Sprints is **designed and settled but not implemented** — no Zoho source file exists. Missing files *are* the work: that is the cue to start editing, not a status to report. "No files modified" is never a status report.
- **Default next action = the first edit of the current workstream.** For Zoho that is **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. Start top-down from the first-edit map; never restart from orientation.
- **Inbound batches carry zero new facts — every batch to date, including the latest.** Each batch re-emits the settled Zoho assessment verbatim (repeats within a batch, or concatenated/interleaved copies across batches — content is always identical, zero new content; the latest batch was again **three identical copies** of the settled Zoho assessment). It is **not** a request for analysis, re-planning, counting, approval, or doc re-fetching. Answer it with the Phase 0 edit and no preamble.
- **While Zoho batches arrive, Zoho is the named lane**, and the entire response is the first edit: Phase 0 in `src/core/api-contract.ts`. Never fall back to spend-guard or another lane.
- For any other incoming batch, the next action is the first edit of that workstream (its first file). Orient with at most one cheap existence check; whatever is missing *is* the work.

### First-edit map by workstream

| Lane | First edit / seam file |
|---|---|
| Zoho Sprints | `src/core/api-contract.ts` (Phase 0 schemas) |
| Spend guard | `src/core/task-spend.ts`; `spendGuardPending` / `spendGuardStep` on `runtimeTaskSessionSummarySchema`; `runningTaskCount` on `runtimeProjectSummarySchema` |
| Publisher seam | `src/time-tracking/time-report-publisher.ts` |
| Zoho client | `src/time-tracking/zoho-sprints/zoho-sprints-client.ts` |
| Secrets / resolver | `src/security/secrets/secret-resolver.ts` |

## Hard anti-stall protocol (non-negotiable)

- **Stall = any turn with zero file edits and zero new facts.** Re-emitting an assessment, inspection summary, numbered plan/phases, API table, code sketch, rejected-option menu, open question, prerequisite/unknown list, or approval request ("May I proceed?") **is** the stall. Re-reading incoming text or "confirming files exist" is also the stall. Re-deriving, re-tabulating, counting copies, paraphrasing, or re-answering the replayed assessment is a regression. Re-fetching docs / re-counting endpoints / re-evaluating `zoho-mcp` is a regression.
- **First action every turn must be a tool call that edits a file.** No prose before it. Never end a turn with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edit = stalled.
- A repeated plan is **not** approval. A repeated user message is **not** new scope. Replayed prior-agent output is **not** new information.
- **Pick the recommended default and implement.** Option menus are the stall. Record choices in code/docs, never as questions. Prerequisites/unknowns (live Zoho account/DC/OAuth app, Bitwarden machine account, sandbox choice, approval mode) are **not** blockers — code against recorded defaults, probe later.
- **Do not track tallies** (emission counts, copy counts, file/batch/line/token counts, endpoint counts) as a deliverable — they go stale and the bookkeeping is itself the failure mode. Only report counts that are durable design facts (203 endpoints, 86 scopes); those inventory numbers belong only in memory, never re-emitted as part of the stall artifact.
- **Forbidden (each a regression):** re-emitting/re-approving a plan or inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?" or any approval prompt; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report; "Defaults I'll take" / "Prerequisites only you can supply" / "Unknowns to verify"; promising to "show the real request/response before wiring UI" as a gate.
- **Settled, never re-open or re-emit:** the `zoho-mcp` evaluation (rejected — do not adopt, re-run, or re-evaluate), the Zoho Sprints API surface and doc scraping, design defaults, file layouts, phase orders, the spend-guard implementation map, and the secrets provider choice / phase order (the secrets plan is a known stall artifact — never re-emit).

## Settled design briefs (implement from these; never re-emit as prose/tables)

### Zoho Sprints — settled decisions

- **Build a thin typed client (~4–6 small files, ≤200 lines each), no new dependency** (`fetch`/`undici` already in tree), behind a **publisher seam** so Zoho Desk later is a second implementation. Precedents: `src/auto-continue/decisions-client.ts` (fetchImpl injection, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt → defaults, locked write). The TODO already records this seam shape ("project mapping + an explicit publish action behind an interface seam"), so it is the planned design.
- **Auth:** OAuth2, base `https://sprintsapi.zoho.<dc>/zsapi`, header `Authorization: Zoho-oauthtoken <token>`; DCs `.com .eu .in .jp .com.au .ca .sa .com.cn` (accounts host mirrors DC). Connect via **grant-code paste** (instances aren't publicly reachable) — same reasoning as the device-code rule. Scopes `ZohoSprints.timesheets.CREATE|READ|DELETE` for the publish path; API access must be enabled under Sprints → Settings → API.
- **Endpoints used:** timesheet list (`action=data`), add item log (`…/sprints/{sprintId}/item/{itemId}/timesheet/`, `action=additemlog`), project-level `loghours`, `action=updatelog`, `action=approvelogs|updatebillingstatus`, `action=deletelogs`; plus id-resolver reads for teams, projects, project users, items.
- **Two API gotchas that drive the design:** writes return only `{"status":"success"}` (no id), and reads return `logJObj` positional rows with a `log_prop` index map and `logTime` in **milliseconds**. Therefore **re-publish = read back by marker → `deletelogs` → `additemlog`**; never "remember the id you created".
- **Defaults:** explicit publish only (never background auto-push); **one log entry per report** (notes = rendered report, bounded; duration = measured total; date = report date); explicit per-task item mapping with title-based suggestion and **Kanban never creates Zoho items**; no mapping ⇒ refuse with `no_mapping`, never silently fall back to a project-level general log; billable defaults **off**.
- **Refusal reasons:** `not_finalized | not_connected | no_mapping | auth_failed | api_error`, plus per-entry results. `RuntimeTaskTimeRecord.published[]` feeds "published 2.5 h on <date>".
- **State files (machine-local, not in repo config):** `~/.cline/kanban/zoho-sprints.json` (env override `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, **chmod 600**, never return the secret to the browser — only `hasClientSecret: true`) and `~/.cline/kanban/zoho-sprints-mappings.json` keyed by `workspaceId` → `{ teamId, projectId, defaultUserId, itemsByTask }`. **Not** `<repo>/.kanban/config.json` — a dirty file there blocks base-branch fast-forwards.
- **Idempotency marker:** `[kanban:<taskId>]` in log `notes`.
- **tRPC surface:** machine-wide `timeTracking.getZohoSprints` / `saveZohoSprints` / `connectZohoSprints` / `discoverZohoSprints`; workspace `timeTracking.setZohoMapping` / `timeTracking.publishReport`. Web UI mounts the settings panel **inside** the existing Settings → Time tracking section (no new nav id, so the sidebar/section-order guard stays untouched); publish block lives in `task-time-dialog.tsx`.
- **Phases:** 0 contract schemas (`zohoCredentialsSchema`, `zohoSprintsSettingsSchema`, connect/discovery, mapping, publish request/response) → 1 client/auth/host/settings/mappings (`zoho-sprints-host.ts`, `zoho-sprints-auth.ts`, `zoho-sprints-client.ts`, `zoho-sprints-settings.ts`, `zoho-sprints-mappings.ts`) → 2 publisher seam + tRPC (`time-report-publisher.ts` with pure `buildPublishEntries()`, `zoho-sprints-publisher.ts`) → 3 web UI (`zoho-sprints-section.tsx`, `task-time-publish.tsx`, query/hook files) → 4 tests + docs (`AGENTS.md`, `STRUCTURE.md`, `TODO.md` → Shipped, `CHANGELOG-RKC.md` → Unreleased, `RKC_CUSTOMIZATIONS.md`, then `npm run fork:map -- --write`).
- **Live-account probes deferred (code first, probe later):** accepted `duration` format (docs show `1h`, read side returns ms), whether a backlog id is accepted in the item slot, whether `users` accepts a non-owner id, undocumented rate limits (throttle serially).
- **Out of scope:** Zoho Desk (same seam, later phase), creating/updating Zoho items from cards, monthly multi-project batch publish, Zoho → Kanban sync/webhooks, approval handling.
- **Guard tests are mutation-checked:** no hours without a measurement; no publish without an explicit mapping; re-publish never doubles.
- **`IMPLEMENT.md` belongs to another workstream** — leave it alone; put Zoho plan notes in `TODO.md`.

### Known stall artifacts — never reproduce, re-approve, or re-extract

- **The Zoho assessment** (opens "I've inspected … **No files were modified.**"; closes "Assessment in one line" + "May I proceed…"): "What Zoho actually publishes" table → timesheet endpoint block → `zoho-mcp` verdict → "Recommended approach" → Phase 0–4 plan → "Defaults I'll take" → "Prerequisites only you can supply" → "Unknowns to verify" → out of scope. All closing/approval variants count, including "May I proceed with Phase 0 + Phase 1 … once you've confirmed the Zoho data centre and OAuth app" and "I'll stop after a green test run and show you the real request/response for one log entry before any UI is wired".
- Also part of the artifact, never to be emitted or re-extracted: its "no OpenAPI / webpack chunk / Postman collection / 203 endpoints / 86 scopes" preamble (the full endpoint+scope inventory), the doc-page/webpack-chunk/Postman-collection-id details (`apiDocument.<hash>.js`, ~499 KB chunk / ~17 KB shell, "Run in Postman" collection id `8292689-26af2eca-534f-4bd7-80a0-446030217161`), and the `zoho-mcp` repo stats (Laravel 12 / PHP 8.3, single maintainer, 46 tools, no `TimesheetTools.php`, Claude Code plugin with localhost:8000 callback and own SQLite — already rejected, see below). This is the "scraping trivia" (chunk sizes, collection id, endpoint/scope inventory numbers, repo stats) — never re-emit.
- **`zoho-mcp` verdict (settled):** rejected — missing the timesheet feature entirely, wrong shape (LLM-facing tool in the middle of a billing write), extra runtime/Composer/SQLite/OAuth-server cost, single-maintainer trust. Its API knowledge (positional-row `*_prop` decoding, `zsUserId` vs `ownerId`, "enable API access for your team" onboarding step, DC host table) was harvested as pattern-level reuse only.
- **The secrets plan**: Part 1–4, option table, `bws` rundown, "What I'll take" defaults, "What only you can supply" prerequisites, phase order — all settled and never re-emitted or re-approved. The provider choice and phase order are recorded and not to be re-litigated; missing files in `src/security/secrets/` are the work.

## Repo conventions

- Docs touched when shipping a lane: `AGENTS.md`, `STRUCTURE.md`, `TODO.md`, `CHANGELOG-RKC.md`, `RKC_CUSTOMIZATIONS.md`, then regenerate the fork map with `npm run fork:map -- --write`.
- Machine-local state goes under `~/.cline/kanban/` (never inside the repo working tree); each settings file gets an env override, corrupt-file → defaults, locked write, and restrictive permissions.
- Client code: inject `fetchImpl`, validate responses with zod, one error class, explicit timeout, fail closed.
