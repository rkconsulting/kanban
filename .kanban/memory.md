# Kanban — project memory

## Status / next action (read first)

- **No Zoho source file exists yet — the first edit is pending in every workstream.** The missing files *are* the work.
- **Default next action = the first edit of the current workstream.** For Zoho that is **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. Start top-down; never restart from orientation.
- **When Zoho batches arrive, Zoho is the named lane**: answer with the Phase 0 edit, no preamble. Never fall back to spend-guard or another lane.
- **Inbound Zoho batches carry zero new facts.** They re-emit the settled assessment verbatim (ending in "May I proceed…" plus prerequisites/unknowns/open-questions lists, the "assessment in one line" recap, and the "I'll stop after a green test run… before any UI is wired" gate) as already-emitted assistant text, not a user request. Nothing to merge; no plan change. Treat every repeat identically.
- **Replayed assistant output is not a directive, not approval, not new scope.** It is not a request for analysis, re-planning, counting, or doc re-fetching. Answer it with the Phase 0 edit.
- Conditional text inside replayed output ("I'll stop after a green test run", "show real request/response before any UI is wired", "once you've confirmed the data centre", "Phase 0 + Phase 1 together", its Prerequisite/Unknown lists, its "out of scope" list) does **not** gate or narrow the next edit.
- The repo TODO already records this shape ("the Zoho Sprints hand-off (project mapping + an explicit publish action) behind an interface seam") — planned, not new.
- The Zoho assessment/plan is settled and recorded below — **do not re-derive it**. Do not redo the API extraction, `zoho-mcp` review, or pipeline inspection; re-inspecting and re-reporting is the failure mode, not progress.
- Live-account credentials (DC, OAuth app, team/project, approval mode, who logs hours) are **user-supplied, not design blockers**. Pick the recorded default, edit, probe later.
- `IMPLEMENT.md` is **another workstream's live plan — leave it alone**; the Zoho plan body goes in a `TODO.md` section instead.

### First-edit map by workstream

| Lane | First edit / seam file |
|---|---|
| **Zoho Sprints (named lane)** | `src/core/api-contract.ts` (Phase 0 schemas) |
| Spend guard | `src/core/task-spend.ts`; `spendGuardPending` / `spendGuardStep` on `runtimeTaskSessionSummarySchema`; `runningTaskCount` on `runtimeProjectSummarySchema` |
| Publisher seam | `src/time-tracking/time-report-publisher.ts` |
| Zoho client | `src/time-tracking/zoho-sprints/zoho-sprints-client.ts` |
| Secrets / resolver | `src/security/secrets/secret-resolver.ts` |

## Hard anti-stall protocol (non-negotiable)

- **Stall = any turn with zero file edits and zero new facts.** Re-emitting an assessment, inspection summary, numbered plan/phases, API table, code sketch, option menu, open question, prerequisite/unknown list, scope list, or approval request ("May I proceed?") **is** the stall. Re-reading incoming text, "confirming files exist", re-deriving replayed text, re-fetching docs, recounting endpoints, or re-evaluating `zoho-mcp` is likewise a regression.
- **First action every turn must be a tool call that edits a file.** No prose before it. An errored tool call is fixed by another tool call; no edit = stalled.
- **Never end a turn with a question or approval request** — the user never answers. A repeated plan is **not** approval; a repeated user message is **not** new scope; replayed prior-agent output is **not** new information. Supersedes older "report once, then wait" / "awaiting approval" guidance.
- Option menus are the stall; record choices in code/docs, never as questions. **Pick the recommended default and implement.** Prerequisites/unknowns are **not** blockers.
- **Category error to avoid:** the replayed text is prior-agent output, so its "May I proceed?" has already been answered by this protocol — proceed.
- **Do not track tallies/counts** (emission counts, files-per-batch, session counts, response lengths, token/line counts). Only durable design facts belong in memory (e.g. the doc inventory: ~203 endpoints, 86 scopes), never re-emitted as a stall artifact.
- **Forbidden (each a regression):** re-emitting/re-approving a plan or inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?"; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report; "Defaults I'll take" / "Prerequisites only you can supply" / "Unknowns to verify"; promising to "show the real request/response before wiring UI" as a gate.
- **Settled, never re-open or re-emit:** the `zoho-mcp` review, the API extraction, the pipeline inspection, the plan/phases, the defaults, the unknowns list, the out-of-scope list.

## Zoho Sprints — settled facts (do not re-research)

### API surface

- Base `https://sprintsapi.zoho.<dc>/zsapi`, header `Authorization: Zoho-oauthtoken <token>`. DCs: `.com`, `.eu`, `.in`, `.jp`, `.com.au`, `.ca`, `.sa`, `.com.cn`; the accounts host mirrors the DC.
- No OpenAPI/Swagger. Docs are a JS SPA (`apidoc.html` is a ~17 KB shell); content lives in a webpack chunk (`static.zohocdn.com/sprints/zsweb/js/apiDocument.<hash>.js`). Only importable artifact is a Postman collection (`8292689-26af2eca-534f-4bd7-80a0-446030217161`). Extracted inventory: ~203 endpoints / 86 scopes.
- Error shape is uniform (`{"status":"success"}` or Zoho error codes).
- Timesheet endpoints are first-class:
  - read: `GET /team/{teamId}/projects/{projectId}/timesheet/` (`action=data`, index/range/listviewtype/logtypes) — scope `timesheets.READ`
  - item log: `POST …/sprints/{sprintId}/item/{itemId}/timesheet/` (`action=additemlog`, `duration`, `date`, `notes`, `users=<zsUserId>`, `isbillable`)
  - project-level: `POST …/loghours/`; update `action=updatelog`; approve/billing `action=approvelogs|updatebillingstatus`; delete `action=deletelogs&logidarr=[…]`
  - id resolution: `/teams/`, `…/projects/`, `…/projects/{id}/users/`, `…/sprints/{backlogId|sprintId}/item/`
- **Design-critical:** the write returns only `{"status":"success"}` (no id). Reads return `logJObj` positional rows with a `log_prop` index map and `logTime` **in milliseconds**. Idempotency must be read-back-based.
- Scopes for our path: `ZohoSprints.timesheets.CREATE|READ|DELETE`. Verdict: good enough, no blockers.
- Onboarding: API access must be enabled under *Sprints → Settings → API* for the team.

### Live-account unknowns (probe later, never blockers)

1. `duration` accepted format — docs show only `1h`; reads return ms. Probe `1.5h` / `90m`.
2. Whether the item-timesheet endpoint accepts a **backlog** id in the `sprintId` slot.
3. Whether `users` tolerates an id other than the token owner's.
4. Rate limits undocumented → throttle conservatively (serial, small delay).

### Explicitly out of scope

Zoho Desk (same seam, own phase later), creating/updating Zoho items from Kanban cards, monthly multi-project batch publish, webhooks/read-back sync Zoho → Kanban, approval handling.

### `zoho-mcp` — rejected (do not re-evaluate)

- Laravel 12 / PHP 8.3+, Composer, SQLite, `php-mcp/laravel`; single maintainer, tiny community; shipped as a Claude Code plugin with a localhost:8000 OAuth callback and its own token DB — an agent product, not a library.
- **Has no timesheet tool at all** (`TimesheetTools.php` absent; `ZohoSprintsService` doesn't wrap timesheet endpoints), so reuse collapses; an LLM-facing MCP is the wrong shape for a deterministic billing write from runtime; adds a second runtime/DB/OAuth server; unvetted credential ownership.
- Worth keeping from it (pattern-level): positional-row + `*_prop` decoding, `zsUserId` vs `ownerId`, the API-access onboarding step, the DC host table.

### Architecture decisions

- Build a thin typed client (no new dependency; global `fetch` is already in the tree) behind a publisher seam, so Zoho Desk is a later second implementation, not a rewrite.
- Follow repo precedents: `src/auto-continue/decisions-client.ts` (fetchImpl injection, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (machine-local file, env override, corrupt → defaults, locked write).
- Machine-local state only: `~/.cline/kanban/zoho-sprints.json` (env `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, **chmod 600**, secrets never returned to the browser — only `hasClientSecret: true`) and `~/.cline/kanban/zoho-sprints-mappings.json` (keyed by `workspaceId` → `{ teamId, projectId, defaultUserId, itemsByTask }`). **Never** `<repo>/.kanban/config.json` — a dirty file there blocks base-branch fast-forwards.
- Files in `src/time-tracking/zoho-sprints/` each ≤200 lines.

### Settled defaults (implement these, do not ask)

1. Explicit runtime-side publish only; never background auto-push (a wrong mapping logs billable hours against someone else's item, and approvals are painful to unwind).
2. One log entry per report: `notes` = bounded rendered report with the task marker `[kanban:<taskId>]`, `duration` = measured total, `date` = report date. Not one entry per line.
3. Explicit per-task item mapping, with title-based suggestion; Kanban never creates Zoho items.
4. No mapping ⇒ refuse with `no_mapping`; never silently fall back to a project-level general log entry.
5. Auth = Zoho grant-code paste flow (Self Client / server app), since instances aren't publicly reachable — same reasoning as the device-code rule. Authorization URL opens via the existing `open` dep, then paste the code.
6. `billable` defaults to off for a first publish; it's a checkbox, not a guess.

### Module / seam layout (settled)

- Phase 0, `src/core/api-contract.ts` (additive): credentials + settings schemas, connect (`grantCode`) and discovery (teams/projects/users/items) requests/responses, per-project mapping, publish request/response with refusal reasons `not_finalized | not_connected | no_mapping | auth_failed | api_error`, and `RuntimeTaskTimeRecord.published[]`.
- Phase 1, `src/time-tracking/zoho-sprints/`: `zoho-sprints-host.ts` (pure DC→host map, `dcFromAccountsHost`), `zoho-sprints-auth.ts`, `zoho-sprints-client.ts`, `zoho-sprints-settings.ts`, `zoho-sprints-mappings.ts`.
- Phase 2: `src/time-tracking/time-report-publisher.ts` (interface + pure `buildPublishEntries()`), `zoho-sprints-publisher.ts` (re-publish = read back by marker → `deletelogs` → `additemlog`), tRPC in `src/trpc/time-tracking-api.ts` + `app-router.ts`: machine-wide `getZohoSprints` / `saveZohoSprints` / `connectZohoSprints` / `discoverZohoSprints`, workspace `setZohoMapping` / `publishReport`.
- Phase 3, web UI: settings section mounted **inside** the existing Settings → Time tracking section (no new nav id, so the sidebar/section-order guard is untouched); publish block in `task-time-dialog.tsx` with item picker, exact-payload preview, and result.
- Phase 4: unit tests incl. mutation-checked guards — no hours without a measurement, no publish without an explicit mapping, re-publish never doubles.

### Docs touchpoints when Zoho ships

`AGENTS.md` (one bullet), `STRUCTURE.md`, `TODO.md` → Shipped, `CHANGELOG-RKC.md` → Unreleased, `RKC_CUSTOMIZATIONS.md` (machine-local state + seam), then `npm run fork:map -- --write`.
