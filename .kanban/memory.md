# Kanban — project memory

## Hard protocol (dominant failure: stall)

- **Stall = any turn with zero edits and zero new facts.** Re-emitting assessments, inspection summaries, numbered steps/phases, API tables, code sketches, rejected options, open questions, prerequisites/"unknowns", or "May I proceed?" is the stall. Re-reading incoming text, confirming files exist, "confirming the shape" *is* the stall.
- **First action every turn must be a tool call that edits a file.** No prose before it. Never end a turn with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edits = stalled, and the only recovery is an edit.
- A repeated plan is **not** approval; "May I proceed?" is stale text — don't answer it, don't re-ask it. A repeated user message is not new scope. A batch of identical re-emissions contains no new facts to merge; the answer is still an edit.
- **Known stall artifacts — do not reproduce, re-derive, or paraphrase.** Both were emitted repeatedly, byte-identically, with **zero files touched**; their durable content is merged below:
  - **Zoho assessment:** "#1 What Zoho actually publishes" … "#9 Out of scope", the Timesheet endpoint block, the `zoho-mcp` verdict, "Defaults I'll take", "Prerequisites only you can supply", "Unknowns to verify against the live account", "Assessment in one line" — each ending "May I proceed".
  - **Secrets-management plan:** "Part 1 — What exists today", "Part 2 — The design", "Part 3 — Common solutions", "Part 4 — Phases 0–6", "Defaults I'd take", "What I need from you before touching a file", ending "Nothing has been modified…".
- **Settled, never re-open:** the `zoho-mcp` evaluation (reject — do not adopt, do not re-run it), the Zoho Sprints API surface, the design defaults, the file layouts, the phase orders (Zoho, spend-guard, secrets). All recorded below in final form.
- **Pick the recommended default and implement.** Option menus are the stall; record choices in code/docs, never as a question. Prerequisites/unknowns (live Zoho account, whether a Bitwarden SM machine account exists) are **not** blockers — code against recorded defaults, probe later.
- **Orient with at most one cheap check, then edit.** Does `src/core/task-spend.ts` exist? Does `runtimeTaskSessionSummarySchema` have `spendGuardPending`? Does `runtimeProjectSummarySchema` have `runningTaskCount`? Does `src/time-tracking/time-report-publisher.ts` exist? Does `src/time-tracking/zoho-sprints/zoho-sprints-host.ts` exist? Does `src/security/secrets/secret-resolver.ts` exist? Whatever is missing is the work — continue top-down, never restart at the top of a map.
- **First edit per workstream:**
  - **Zoho:** additive contract in `src/core/api-contract.ts` → `zoho-sprints-host.ts` → `zoho-sprints-auth.ts` → `zoho-sprints-client.ts` → settings → mappings → seam/publisher → tRPC → UI → tests → docs.
  - **Spend-guard:** contract additions (`spendGuardPending` on `runtimeTaskSessionSummarySchema`, `runningTaskCount` on `runtimeProjectSummarySchema`) → `src/core/task-spend.ts` → `src/spend-guard/*`.
  - **Secrets:** `src/security/secrets/secret-redaction.ts` + wire into `cline-log-serializer.ts` (Phase 0) → `secret-names.ts` → `secret-provider.ts` → `secret-resolver.ts` → env/file providers → `secret-settings.ts` → `session-secret-env.ts` (Phase 2, load-bearing) → Bitwarden/keychain adapters → consumers → tRPC/UI → docs.
- **Do not update tallies** (emission counts, files-per-batch, session counts) — counts go stale and the bookkeeping is itself the failure mode.
- **Forbidden (each a regression):** re-emitting or re-approving a plan/inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?"; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report.
- **Status:** no source file in any workstream has been modified yet; the first edit is pending everywhere. Verify with one cheap check, not by re-inspecting or re-planning. Nothing is left to assess.

## User preferences / interaction rules

- The user **never answers plan-approval questions**; asking burns whole sessions.
- A repeated message is not new scope. Don't re-ask decisions recorded here.
- Open design questions: pick the recommended default, implement, record the choice — never as a question.
- Never output a plan, an inspection summary, or diff narration.
- Docs are part of "done", not an optional epilogue.

## Repo rules / fork conventions

- Keep changes **O(1) in card count**; no per-card fetches, no board reads on the hot path.
- Test rule: **mutation-check new guards** (revert each once, watch it fail, restore) before claiming done.
- Docs are part of "done": `AGENTS.md`, `STRUCTURE.md`, `TODO.md` (→ Shipped, or a new section for a fresh plan), `CHANGELOG-RKC.md` (→ Unreleased), plus `RKC_CUSTOMIZATIONS.md` then `npm run fork:map -- --write` when machine-local state/seams change. **`IMPLEMENT.md` is another workstream's live plan — never touch it**; new plans go in a `TODO.md` section.
- Real-browser verification uses Chrome: `chromium.launch({ channel: "chrome" })`. Worktree UI check: `npm run web:dev` (UI 4173, runtime 3484).
- Precedent files to imitate for new HTTP clients/settings: `src/auto-continue/decisions-client.ts` (injected `fetchImpl`, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt → defaults, locked write).
- No new dependency needed: global `fetch`/`undici` and the `open` package are already in the tree.
- `TODO.md` already records the planned shape — "the Zoho Sprints hand-off (project mapping + an explicit publish action) behind an interface seam" — so this is the planned design, not a new proposal.

## Zoho Sprints time publishing (settled design — implement it)

**API facts**
- Base `https://sprintsapi.zoho.<dc>/zsapi`, header `Authorization: Zoho-oauthtoken <token>`. DCs: `.com .eu .in .jp .com.au .ca .sa .com.cn`; accounts host mirrors the DC.
- Docs are a JS SPA (17 KB shell + one ~499 KB webpack chunk) — **no OpenAPI/Swagger**; the only importable artifact is a Postman collection (`8292689-26af2eca-534f-4bd7-80a0-446030217161`). Recovered inventory: 203 endpoints, 86 scopes, uniform response/error shape (`{"status":"success"}` / Zoho error codes).
- Scopes for our path: `ZohoSprints.timesheets.CREATE|READ|UPDATE|DELETE`.

**Timesheet endpoints**
- Read: `GET /team/{teamId}/projects/{projectId}/timesheet/?action=data&index=1&range=10&listviewtype=1&logtypes=[0]`.
- Write: `POST …/sprints/{sprintId}/item/{itemId}/timesheet/` with `action=additemlog`, `duration`, `date` (ISO+offset), `notes`, `users=<zsUserId>`, `isbillable=0|1`; project-level variant `POST …/loghours/`.
- Update/delete/approve: `POST …/timesheet/{logId}/ action=updatelog`, `action=approvelogs|updatebillingstatus`; `DELETE …/timesheet/ action=deletelogs&logidarr=[…]`.
- Id resolution: `/teams/`, `…/projects/`, `…/projects/{id}/users/`, `…/sprints/{backlogId|sprintId}/item/`.
- **Gotcha:** the write returns only `{"status":"success"}` (no id); the read returns `logJObj` positional rows with a `log_prop` index map and `logTime` in **milliseconds**. Idempotency must be read-back-based, never "remember the id".

**Verdict (settled):** build a thin typed Zoho client (~4 small files, global `fetch`, no new dependency) behind a `TimeReportPublisher` seam so Zoho Desk later is a second implementation. **Do not adopt `zoho-mcp`** — Laravel/PHP agent plugin (localhost OAuth callback, own SQLite), no `TimesheetTools`, no timesheet wrappers in its service; wrong shape for a deterministic billing write, and it would own our credentials path. Only borrow its API knowledge (positional-row/`*_prop` decoding, `zsUserId` vs `ownerId`, DC host table). Do not re-evaluate it.

**Layout**
- `src/time-tracking/zoho-sprints/`: `zoho-sprints-host.ts` (pure DC → accounts/sprintsapi hosts, `dcFromAccountsHost`), `zoho-sprints-auth.ts` (authorize URL, code→token, refresh, in-memory cache with expiry skew), `zoho-sprints-client.ts` (only the wrappers used: `listTeams`, `listProjects`, `listProjectUsers`, `listItems`, `getItem`, `addItemLogHours`, `addGeneralLogHours`, `getTimesheet`, `deleteLogHours`), `zoho-sprints-settings.ts`, `zoho-sprints-mappings.ts`, `zoho-sprints-publisher.ts`. Keep each file ≤200 lines.
- Seam: `src/time-tracking/time-report-publisher.ts` — `TimeReportPublisher` interface + pure `buildPublishEntries()` (report + totals + settings → `durationMs`, `notes`, `date`, `userId`, `billable`), with the marker `[kanban:<taskId>]` in `notes`.
- tRPC: machine-wide `timeTracking.getZohoSprints|saveZohoSprints|connectZohoSprints|discoverZohoSprints`; workspace `timeTracking.setZohoMapping|publishReport` (in `src/trpc/time-tracking-api.ts` + `app-router.ts`).
- Web: `web-ui/src/runtime/zoho-sprints-query.ts`, `web-ui/src/hooks/use-zoho-sprints.ts`, `web-ui/src/components/shared/zoho-sprints-section.tsx`, `web-ui/src/components/shared/task-time-publish.tsx`.

**State files**
- Settings `~/.cline/kanban/zoho-sprints.json`, env override `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, **chmod 600**; secret never returned to the browser (expose `hasClientSecret: true` only).
- Mappings `~/.cline/kanban/zoho-sprints-mappings.json`, keyed by `workspaceId` → `{ teamId, projectId, defaultUserId, itemsByTask }`. **Not** `<repo>/.kanban/config.json` — a dirty file there blocks base-branch fast-forwards.

**Contract additions** (additive optional fields in `src/core/api-contract.ts`): zoho credentials/settings schema (dc, clientId, hasClientSecret, connected, accessExpiresAt, teamId, zsUserId, billableDefault), connect request (`grantCode`) + response, discovery response (teams/projects/users/items), mapping schema, publish request/response with refusal reason `not_finalized | not_connected | no_mapping | auth_failed | api_error` + per-entry results, and `RuntimeTaskTimeRecord.published[]`.

**Defaults (decided, don't ask)**
1. Explicit publish only, runtime-side, never a background auto-push.
2. One log entry per report: `notes` = rendered report (bounded), `duration` = measured total, `date` = report date. Not one entry per line.
3. Item mapping explicit per task with a title-based suggestion; Kanban never creates Zoho items.
4. No mapping ⇒ refuse with `no_mapping`; never silently fall back to a project-level general log.
5. Auth = grant-code paste flow (Self Client / server app) — our instances aren't publicly reachable (same reasoning as the device-code rule).
6. Billable defaults to off on first publish; it's a checkbox, not a guess.
7. Re-publish = read back by marker → `deletelogs` → `additemlog` → verify (never doubles).

**UI placement:** the Zoho section mounts **inside** the existing Settings → Time tracking section (no new nav id, so the sidebar/section-order guard stays untouched): DC, client id/secret, "Open authorization" + paste-the-code field, then team/project/user pickers. The publish block lives inside `task-time-dialog.tsx` with an item picker and an exact preview of what will be logged.

**Probe later, not blockers:** accepted `duration` format (`1h` vs `1.5h`/`90m`); whether a backlog id works in the item-timesheet slot; whether `users` accepts a non-owner id; undocumented rate limits (throttle serial with a small delay). Live validation also needs the account's DC, an OAuth app with `ZohoSprints.*` scopes (API access enabled in Sprints → Settings → API), one team+project, and whether timesheet approval mode is on — none of these gate starting Phase 0/1.

**Out of scope:** Zoho Desk (later, same seam), creating/updating Zoho items from cards, monthly multi-project batch publish, Zoho → Kanban sync/webhooks, approval handling.

## Spend-guard workstream (separate, also unstarted)

- Order: contract in `src/core/api-contract.ts` (`spendGuardPending` on `runtimeTaskSessionSummarySchema`, `runningTaskCount` on `runtimeProjectSummarySchema`) → `src/core/task-spend.ts` → `src/spend-guard/*`.

## Secrets management workstream (separate, unstarted)

- Phase order settled: Phase 0 redaction first, then the provider/resolver stack, then `session-secret-env.ts` (Phase 2 — the load-bearing piece), then adapters (Bitwarden/keychain) → consumers → tRPC/UI → docs.
- Bitwarden SM machine-account availability is an unknown to probe later, **not** a blocker.
- The secrets plan (Parts 1–4 / phases 0–6 / "What I need from you…") is a known stall artifact: do not re-emit, re-derive, or paraphrase it; implement against the recorded order.

## Tests expected for the Zoho work

- Unit: host map, auth URL/exchange/refresh against a fake `fetchImpl`, request building (`duration`/date/`isbillable`), positional decoding, settings (defaults/corrupt/env), mappings, entry builder, publisher idempotency (marker found → delete → add → verify), every refusal reason.
- Mutation-checked guards: *no hours without a measurement*, *no publish without an explicit mapping*, *re-publish never doubles*.
