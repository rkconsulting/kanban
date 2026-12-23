# Kanban — project memory

## Anti-stall protocol
- **Stall = any turn with zero edits and zero new facts.** Re-emitting assessments, inspection summaries, numbered plans/phases, API tables, code sketches, rejected options, open questions, prerequisites/unknowns, or “May I proceed?” *is* the stall. Re-reading incoming text, confirming files exist, “confirming the shape” is also the stall.
- **First action every turn: a tool call that edits a file.** No prose before it. Never end with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edit = stalled; the only recovery is an edit.
- A repeated plan is **not** approval. A repeated user message is **not** new scope. Identical re-emissions contain no new facts; answer with an edit.
- **If an incoming batch is only a repeat of a settled assessment, the whole response is the first edit in the current workstream’s order.** No summary, no acknowledgement.
- **Known stall artifact (Zoho assessment):** the “What Zoho actually publishes” table → timesheet endpoint block → `zoho-mcp` verdict → “Recommended approach” → Phase 0–4 plan → “Defaults I'll take” → “Prerequisites only you can supply” → “Unknowns to verify…” → “Assessment in one line” → “May I proceed with Phase 0 + Phase 1”. Emitted byte-identically at least three times with zero files touched. Its *facts* are now recorded below; the artifact must never be reproduced, re-derived, or paraphrased.
- **Secrets-plan artifact** has the same status (Part 1–4, option table, `bws` rundown, “What I need from you before touching a file”, “Nothing has been modified…”) — never reproduce.
- **Settled, never re-open:** `zoho-mcp` (rejected — do not adopt, do not re-run, do not re-evaluate), Zoho Sprints API surface, design defaults, file layouts, phase orders, spend-guard implementation map, secrets provider choice/phase order. No option menus; no re-litigating providers or seams.
- **Pick the recommended default and implement.** Record choices in code/docs, never as questions. Prerequisites/unknowns (live Zoho account, DC, OAuth app, Bitwarden machine account, sandbox choice) are **not blockers** — code against recorded defaults, probe later.
- **Orient with at most one cheap check, then edit.** Check only: `src/core/task-spend.ts`; `runtimeTaskSessionSummarySchema.spendGuardPending`; `runtimeProjectSummarySchema.runningTaskCount`; `src/time-tracking/time-report-publisher.ts`; `src/time-tracking/zoho-sprints/zoho-sprints-host.ts`; `src/security/secrets/secret-resolver.ts`. Whatever is missing is the work. Continue top-down; never restart at the top of a map.
- **Do not update tallies** (emission counts, files-per-batch, session counts).
- **Forbidden regressions:** re-emitting/re-approving a plan or inspection summary; reproducing/re-asking prerequisites, unknowns, or open questions; answering “May I proceed?”; restating API-fact tables; narrating prior sessions; diff narration; “no files were modified” as a status report.
- **Status:** no source file in any workstream has been modified yet; the first edit is pending everywhere.

## Order of work
1. **Spend guard** (current) → 2. **A** (per-project spinners) → 3. **B** (scroll-to-bottom) → 4. **Zoho time publishing**. Secrets is a separate lane. A/B/Zoho may go first only if the user names it.

**First edit per workstream:**
- **Spend guard:** contract additions (`spendGuardPending`/`spendGuardStep` on `runtimeTaskSessionSummarySchema`, `runningTaskCount` on `runtimeProjectSummarySchema`) → `src/core/task-spend.ts` → `src/spend-guard/*`.
- **Zoho:** additive contract in `src/core/api-contract.ts` → `zoho-sprints-host.ts` → `zoho-sprints-auth.ts` → `zoho-sprints-client.ts` → settings → mappings → seam/publisher → tRPC → UI → tests → docs.
- **Secrets:** `src/security/secrets/secret-redaction.ts` + wire into `cline-log-serializer.ts` (Phase 0) → `secret-names.ts` → `secret-provider.ts` → `secret-resolver.ts` → env/file providers → `secret-settings.ts` → `session-secret-env.ts` (Phase 2, load-bearing) → Bitwarden/keychain adapters → consumers → tRPC/UI → docs.

## Workstreams
- **Spend guard** — machine-wide confirm-every-$X guard on a task's total spend (current).
- **A — per-project “agent working” spinners** in sidebar project rows: 12 px spinner at far left of the count-pill line; header total becomes cross-project.
- **B — transcript “scroll to bottom” control sits one status band too high.**
- **Zoho time publishing** — explicit runtime-side publish of a task's measured time report to Zoho Sprints timesheets behind a publisher seam (Phase 0 contract → Phase 1 module: client, discovery, mapper, publisher).
- **Secrets management** — redaction, provider/resolver stack, machine secret adapters (unstarted; design settled).
- **Sandbox** — own card, deliberately separate from secrets (different axis: filesystem/network).

## Zoho Sprints — settled API facts (do not re-extract)
- Docs are a JS SPA (17 KB shell + ~499 KB webpack data chunk); **no OpenAPI/Swagger**. Only importable artifact is a Postman collection. Inventory: 203 endpoints, 86 OAuth scopes.
- Base `https://sprintsapi.zoho.<dc>/zsapi`, header `Authorization: Zoho-oauthtoken <token>`. DCs: `.com .eu .in .jp .com.au .ca .sa .com.cn`; accounts host mirrors the DC (`dcFromAccountsHost`).
- Success shape is `{"status":"success"}`; errors are Zoho numeric codes.
- **Timesheet endpoints exist and are first-class**: read `GET /team/{t}/projects/{p}/timesheet/` (`action=data&index&range&listviewtype&logtypes=[0]`, scope `timesheets.READ`); item log `POST /team/{t}/projects/{p}/sprints/{s}/item/{i}/timesheet/` (`action=additemlog&duration&date&notes&users&isbillable`, `timesheets.CREATE`); project-level `POST …/loghours/`; `updatelog` / `approvelogs` / `updatebillingstatus`; `deletelogs&logidarr=[…]`.
- Id resolution reads: `/teams/`, `…/projects/`, `…/projects/{id}/users/`, `…/sprints/{backlogId|sprintId}/item/`.
- **Write returns no id**; read returns positional `logJObj` rows + `log_prop` index map, `logTime` in **ms**. ⇒ idempotency must be read-back-based, never “remember the id”.
- `users` = `zsUserId` (distinct from `ownerId`). API access must be enabled per team under *Sprints → Settings → API*.
- `zoho-mcp` (Laravel/PHP, single author, Claude Code plugin, tokens in its own SQLite) has **no timesheet tools at all** — rejected. Its only value was API knowledge, now recorded above.
- **Live probes still owed (not blockers):** accepted `duration` format beyond `1h`; whether the item-timesheet path accepts a backlog id; whether `users` may name someone other than the token owner; undocumented rate limits (throttle serial + small delay).

## Zoho Sprints — settled design (do not re-derive)
**Shape:** thin typed client in `src/time-tracking/zoho-sprints/` (no new dependency; global `fetch`/`undici` present) behind a `TimeReportPublisher` seam so Zoho Desk is a second implementation, not a rewrite. Files ≤200 lines each: `zoho-sprints-host.ts` (pure DC mapping), `zoho-sprints-auth.ts` (authorize URL, code→token, refresh, expiry skew), `zoho-sprints-client.ts` (only needed wrappers + `log_prop` decoding + duration formatting), `zoho-sprints-settings.ts`, `zoho-sprints-mappings.ts`, `zoho-sprints-publisher.ts`.
**Precedents to copy:** `src/auto-continue/decisions-client.ts` (fetchImpl injection, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt→defaults, locked write).
**State files:** `~/.cline/kanban/zoho-sprints.json` (`KANBAN_ZOHO_SPRINTS_SETTINGS_PATH` override, locked write, chmod 600, only `hasClientSecret: true` ever returned to the browser) and `~/.cline/kanban/zoho-sprints-mappings.json` keyed by `workspaceId` → `{ teamId, projectId, defaultUserId, itemsByTask }`. **Never** `<repo>/.kanban/config.json` — a dirty file there blocks base-branch fast-forwards.
**Contract:** additive schemas in `src/core/api-contract.ts` (settings, connect/discovery req+res, mapping, publish req/res with reasons `not_finalized | not_connected | no_mapping | auth_failed | api_error` + per-entry results, `RuntimeTaskTimeRecord.published[]`).
**tRPC:** machine-wide `timeTracking.getZohoSprints|saveZohoSprints|connectZohoSprints|discoverZohoSprints`; workspace-scoped `setZohoMapping`, `publishReport`.
**UI:** `zoho-sprints-section.tsx` mounted **inside** the existing Settings → Time tracking section (no new nav id, keeps the sidebar/section-order guard intact); publish block inside `task-time-dialog.tsx` with item picker, preview, result. Kanban never creates Zoho items.
**Defaults (settled):** explicit publish only, runtime-side, never background auto-push; **one log entry per report** with `notes` carrying the `[kanban:<taskId>]` marker; re-publish = read back by marker → `deletelogs` → `additemlog`; explicit per-task item mapping with title-based suggestion; no mapping ⇒ refuse with `no_mapping` (never fall back to a silent project-level log); auth via grant-code paste flow (instances aren't publicly reachable); billable defaults off.
**Tests:** host map, auth URL/exchange/refresh against fake `fetchImpl`, request building (duration/date/isbillable), positional decoding, settings defaults/corrupt/env, mappings, entry builder, publisher idempotency, every refusal reason. Mutation-checked guards: no hours without a measurement, no publish without explicit mapping, re-publish never doubles.
**Out of scope:** Zoho Desk (same seam, later), creating/updating items from cards, multi-project batch publish, webhooks/read-back sync, approval handling.

## Repo conventions & gotchas
- `IMPLEMENT.md` belongs to another workstream's live plan — leave it alone; put new plans in `TODO.md`.
- Doc updates after a feature lands: `AGENTS.md`, `STRUCTURE.md`, `TODO.md` → Shipped, `CHANGELOG-RKC.md` → Unreleased, `RKC_CUSTOMIZATIONS.md` (machine-local state + seam), then `npm run fork:map -- --write`.
- Machine-local state always lives under `~/.cline/kanban/` with an env-path override, locked writes, and corrupt→defaults; never inside the repo working tree.
