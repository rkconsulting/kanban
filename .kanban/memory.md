# Kanban — project memory

## Status / next action

- **First edit is still pending in every workstream — no source file modified yet.** In the Zoho lane, **Phase 0 remains the pending first edit**. Zoho Sprints is **designed and settled but not implemented** — no Zoho source file exists yet. Missing files *are* the work: that is the cue to start editing, not a status to report. "No files modified" / "No files were modified" is never a status report.
- **Default next action = the first edit of the current workstream.** For Zoho that is **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. For other lanes use the first-edit map below. Start top-down from the map — never restart from orientation.
- **Inbound batches carry zero new facts — every batch to date, including the latest.** Each batch re-emits the settled Zoho assessment verbatim (identical repeats within a batch; concatenated/interleaved copies across batches; the latest batch was again **three identical copies**). Content is identical every time; **zero new content**. It is **not** a request for analysis, re-planning, counting, approval, or doc re-fetching. Answer it with the Phase 0 edit and no preamble.
- **While Zoho batches arrive, Zoho is the named lane**, and the entire response is the first edit: **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. Never fall back to spend-guard or another lane.
- For any other incoming batch, the next action is the **first edit of that workstream** (its first file). Orient with at most one cheap existence check; whatever is missing *is* the work.

### First-edit map by workstream

| Lane | First edit / seam file |
|---|---|
| Zoho Sprints | `src/core/api-contract.ts` (Phase 0 schemas) |
| Spend guard | `src/core/task-spend.ts`; `spendGuardPending` / `spendGuardStep` on `runtimeTaskSessionSummarySchema`; `runningTaskCount` on `runtimeProjectSummarySchema` |
| Publisher seam | `src/time-tracking/time-report-publisher.ts` |
| Zoho client | `src/time-tracking/zoho-sprints/zoho-sprints-client.ts` |
| Secrets / resolver | `src/security/secrets/secret-resolver.ts` |

## Hard anti-stall protocol (non-negotiable)

- **Stall = any turn with zero file edits and zero new facts.** Re-emitting an assessment, inspection summary, numbered plan/phases, API table, code sketch, rejected-option menu, open question, prerequisite/unknown list, or approval request ("May I proceed?") **is** the stall. Re-reading incoming text or "confirming files exist" is also the stall. Re-deriving, re-tabulating, describing/tallying/profiling/counting copies, paraphrasing, or re-answering the replayed assessment is a regression. Re-fetching docs, recounting endpoints, or re-evaluating `zoho-mcp` is likewise a regression.
- **First action every turn must be a tool call that edits a file.** No prose before it. Never end a turn with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edit = stalled.
- A repeated plan is **not** approval. A repeated user message is **not** new scope. Replayed prior-agent output is **not** new information. This supersedes older "report once, then wait" / "awaiting approval" guidance for replayed batches.
- **Pick the recommended default and implement.** Option menus are the stall. Record choices in code/docs, never as questions. Prerequisites/unknowns (live Zoho account/DC/OAuth app, Bitwarden machine account, sandbox choice, approval mode) are **not** blockers — code against recorded defaults, probe later.
- **Orient with at most one cheap existence check**, only for the current workstream's first file (see map). Whatever is missing *is* the work — continue top-down, never restart.
- **Do not update tallies / track counts** (emission counts, files-per-batch, session counts, response lengths, token/line counts, endpoint counts, copy counts, file counts) as a deliverable — counts go stale, the bookkeeping is itself the failure mode, and it is not progress. Only report counts where they are durable design facts (e.g. the doc-inventory numbers: 203 endpoints, 86 scopes); those inventory numbers belong only in memory, never re-emitted as part of the stall artifact.
- **Forbidden (each a regression):** re-emitting/re-approving a plan or inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?" or any approval prompt; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report; "Defaults I'll take" / "Defaults I'll take (no question needed)" / "Prerequisites only you can supply" / "Unknowns to verify" / "Unknowns to verify against the live account"; promising to "show the real request/response before wiring UI" as a gate.
- **Settled, never re-open or re-emit:** the `zoho-mcp` evaluation (rejected — do not adopt, re-run, or re-evaluate), the Zoho Sprints API surface and doc scraping, design defaults, file layouts, phase orders, the spend-guard implementation map, and the secrets provider choice / phase order (the secrets plan is a known stall artifact — never re-emit).

## Working agreements

- **Plan first (genuinely new non-replayed work only):** inspect code, then a concrete plan naming exact files/lines/invariants; stop for approval. A short directive means **implement, don't re-plan**. On replayed batches the anti-stall protocol overrides: first action is an edit; a repeated plan is not approval.
- **"Inspect only, no write tools" is absolute:** leave worktree clean; state "no files have been modified" even on plan turns. Never use that as a status report for an edit lane.
- **Remote inspection is read-only:** `git log`, `git cat-file -e`, `gh api`, `gh pr list` only; no `git fetch`, no network/remote mutations.
- **Landing:** commit on feature branch → integrate (rebase) → push → fast-forward local checkout. **Never fast-forward if the local checkout has commits not on origin**; report it as deliberately untouched. Report commit hash + one short line per item (commit, pushed, local checkout, follow-up), not an essay.
- **Never re-emit a delivered plan/report/completion summary.** Trust *Recorded deliveries*. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, re-inspect, touch files

## Settled design briefs (implement from these; never re-emit as prose/tables)

### Zoho Sprints — settled decisions (not yet implemented)

#### API facts (durable)

- Public docs are a JS SPA; content lives in one webpack chunk. **No OpenAPI/Swagger.** The only importable artifact is a Postman collection. Extracted inventory: **203 endpoints, 86 OAuth scopes** — enough to type a client without the docs UI. Durable design facts, not a stall preamble to re-extract.
- Base `https://sprintsapi.zoho.<dc>/zsapi`, header `Authorization: Zoho-oauthtoken <token>`. DCs: `.com`, `.eu`, `.in`, `.jp`, `.com.au`, `.ca`, `.sa`, `.com.cn`; the accounts host mirrors the DC. Uniform error shape (`{"status":"success"}` vs. Zoho error codes). Teams must have API access enabled under *Sprints → Settings → API*.
- **Timesheet is first-class** (scopes `ZohoSprints.timesheets.READ|CREATE|DELETE`): read via `GET /team/{teamId}/projects/{projectId}/timesheet/` (`action=data&index=1&range=10&listviewtype=1&logtypes=[0]`); add item log via `POST …/sprints/{sprintId}/item/{itemId}/timesheet/` with `action=additemlog` + `duration`, `date` (ISO+offset), `notes`, `users` (a `zsUserId`), `isbillable`; project-level (no item) log via `POST …/loghours/`; update via `POST …/timesheet/{logId}/` `action=updatelog`; delete via `DELETE …/timesheet/` with `action=deletelogs` + `logidarr`. Bulk `approvelogs` / `updatebillingstatus` (approval/billing-status) actions also exist.
- ID-resolution reads: `/teams/`, projects, project users, and items under `/sprints/{backlogId|sprintId}/item/`.
- **Write returns only `{"status":"success"}` (no id).** The read returns `logJObj` **positional** rows decoded through a `log_prop` index map, with `logTime` in **milliseconds**. ⇒ idempotency must be **read-back based**, not "remember the id you created": read back by marker → `deletelogs` → `additemlog`, using a `[kanban:<taskId>]` marker in `notes`.
- Open (non-blocking) unknowns for live probing: accepted `duration` format (docs only show `1h`, read side returns ms), whether the item-log path accepts a backlog id, whether `users` accepts a non-owner id, rate limits (throttle conservatively: serial + small delay).

#### Approach and precedents

- Thin typed Zoho client (~4–6 small files, ≤200 lines each, **no new dependency** — global `fetch`/`undici` already in tree) behind a **publisher seam** so Zoho Desk later is a second implementation, not a rewrite.
- Follow repo precedents: `src/auto-continue/decisions-client.ts` (fetchImpl injection, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt → defaults, locked write).
- Matches the TODO's already-recorded shape: "the Zoho Sprints hand-off (project mapping + an explicit publish action) behind an interface seam".
- Auth connection via **grant-code paste** (instances aren't publicly reachable) — same reasoning as the device-code rule.

#### Decisions / defaults

- **Explicit publish only**, runtime-side; never background auto-push. **One log entry per report** (notes = rendered report, bounded; duration = measured total; date = report date). Explicit per-task item mapping with title-based suggestion; **Kanban never creates Zoho items**. No mapping ⇒ refuse with `no_mapping`, never silently fall back to a project-level general log. Billable defaults **off**.
- **Refusal reasons:** `not_finalized | not_connected | no_mapping | auth_failed | api_error`, plus per-entry results. `RuntimeTaskTimeRecord.published[]` feeds "published 2.5 h on <date>".
- **State files (machine-local, not in repo config):** `~/.cline/kanban/zoho-sprints.json` (env override `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, **chmod 600**, never return the secret to the browser — only `hasClientSecret: true`) and `~/.cline/kanban/zoho-sprints-mappings.json` keyed by `workspaceId` → `{ teamId, projectId, defaultUserId, itemsByTask }`. **Not** `<repo>/.kanban/config.json` — a dirty file there blocks base-branch fast-forwards.
- **Idempotency marker:** `[kanban:<taskId>]` in log `notes`.
- **tRPC surface:** machine-wide `timeTracking.getZohoSprints` / `saveZohoSprints` / `connectZohoSprints` / `discoverZohoSprints`; workspace `timeTracking.setZohoMapping` / `timeTracking.publishReport`. Web UI mounts the settings panel **inside** the existing Settings → Time tracking section (no new nav id, so the sidebar/section-order guard stays untouched); publish block lives in `task-time-dialog.tsx`.
- **Phases:** 0 contract schemas (`zohoCredentialsSchema`, `zohoSprintsSettingsSchema`, connect/discovery, mapping, publish request/response) → 1 client/auth/host/settings/mappings (`zoho-sprints-host.ts`, `zoho-sprints-auth.ts`, `zoho-sprints-client.ts`, `zoho-sprints-settings.ts`, `zoho-sprints-mappings.ts`) → 2 publisher seam + tRPC (`time-report-publisher.ts` with pure `buildPublishEntries()`, `zoho-sprints-publisher.ts`) → 3 web UI (`zoho-sprints-section.tsx`, `task-time-publish.tsx`, query/hook files) → 4 tests + docs (`AGENTS.md`, `STRUCTURE.md`, `TODO.md` → Shipped, `CHANGELOG-RKC.md` → Unreleased, `RKC_CUSTOMIZATIONS.md`, then `npm run fork:map -- --write`).
- **Live-account probes deferred (code first, probe later):** accepted `duration` format, backlog id in item slot, non-owner `users`, undocumented rate limits (throttle serially).
- **Out of scope:** Zoho Desk (same seam, later phase), creating/updating Zoho items from cards, monthly multi-project batch publish, Zoho → Kanban sync/webhooks, approval handling.
- **Guard tests are mutation-checked:** no hours without a measurement; no publish without an explicit mapping; re-publish never doubles.
- **`IMPLEMENT.md` belongs to another workstream** — leave it alone; put Zoho plan notes in `TODO.md`.

### Rejected: `zoho-mcp` (settled — do not adopt or re-evaluate)

- Laravel/PHP Claude-Code plugin (Laravel 12 / PHP 8.3+, Composer, SQLite), MIT, single maintainer, own SQLite + localhost OAuth callback server, **no timesheet tool at all** (no `TimesheetTools.php`, not wrapped by `ZohoSprintsService` — the one capability we need), wrong shape for a deterministic billing write (agent in the middle of a billing write), second runtime, untrusted credential owner. Only three tool-level test files; the HTTP client itself is tested. Repo stats: 59 commits, 4 stars, 46 tools, 25 KB `ZohoSprintsServiceTest`.
- Keep only its API pattern knowledge: positional-row + `*_prop` decoding, `zsUserId` vs `ownerId`, the "enable API access for your team" onboarding step, the DC host table.

### Known stall artifacts — never reproduce, re-approve, or re-extract

- **The Zoho assessment** (opens "I've inspected … **No files were modified.**"; closes with "Assessment in one line" + "May I proceed…"): "What Zoho actually publishes" table → timesheet endpoint block → `zoho-mcp` verdict → "Recommended approach" → Phase 0–4 plan → "Defaults I'll take" / "Defaults I'll take (no question needed)" → "Prerequisites only you can supply" → "Unknowns to verify against the live account" / "Unknowns to verify" → out of scope. All closing/approval variants count, incl. "May I proceed with Phase 0 + Phase 1 …", "…once you've confirmed the Zoho data centre and OAuth app", and "I'll stop after a green test run and show you the real request/response for one log entry before any UI is wired".
- Also part of the artifact, and never to be emitted, re-fetched, re-counted, or re-extracted: its "no OpenAPI / webpack chunk / Postman collection / 203 endpoints / 86 scopes" preamble (a full endpoint+scope inventory), the doc-page/webpack-chunk/Postman-collection-id details (`apiDocument.<hash>.js`, ~499 KB / ~17 KB shell, "Run in Postman" collection id `8292689-26af2eca-534f-4bd7-80a0-446030217161`), and the `zoho-mcp` repo stats (see the rejected-mcp block above: Laravel 12 / PHP 8.3+, Composer, SQLite, MIT, single maintainer, 59 commits, 4 stars, 46 tools, 25 KB `ZohoSprintsServiceTest`, no `TimesheetTools.php`, Claude Code plugin with localhost:8000 callback and own SQLite).
- **The secrets plan**: Part 1–4, option table, `bws` rundown, "What I need from you before touching a file" / "What I'll take" defaults / "What only you can supply" prerequisites, phase order — all settled and never re-emitted or re-approved. The provider choice and phase order are recorded and not to be re-litigated; missing files in `src/security/secrets/` are the work.
- Their *conclusions* are already merged above; nothing in these artifacts is new information.

## Repo conventions

- Docs touched when shipping a lane: `AGENTS.md`, `STRUCTURE.md`, `TODO.md`, `CHANGELOG-RKC.md`, `RKC_CUSTOMIZATIONS.md`, then regenerate the fork map with `npm run fork:map -- --write`.
- Machine-local state goes under `~/.cline/kanban/` (never inside the repo working tree); each settings file gets an env override, corrupt-file → defaults, locked write, and restrictive permissions.
- Client code: inject `fetchImpl`, validate responses with zod, one error class, explicit timeout, fail closed.
