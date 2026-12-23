# Kanban — project memory

## Anti-stall protocol
- **Stall = any turn with zero edits and zero new facts.** Re-emitting assessments, inspection summaries, numbered plans/phases, API tables, code sketches, rejected options, open questions, prerequisites/unknowns, or “May I proceed?” is the stall. Re-reading text, confirming files exist, or “confirming the shape” is also the stall.
- **First action every turn: a tool call that edits a file.** No prose before it. Never end with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edit = stalled; the only recovery is an edit.
- A repeated plan is **not** approval. A repeated user message is **not** new scope. Identical re-emissions contain no new facts; answer with an edit.
- **Known stall artifacts — never reproduce, re-derive, or paraphrase:**
  - Zoho assessment (“#1 What Zoho actually publishes” … “#9 Out of scope”, timesheet endpoint block, `zoho-mcp` verdict, “Recommended approach”, Phase 0–4 plan, “Defaults I'll take”, “Prerequisites only you can supply”, “Unknowns to verify…”, “Assessment in one line”, “May I proceed with Phase 0 + Phase 1”).
  - Secrets plan (“Part 1 — What exists today” … “Part 4 — Phases 0–6”, “Common solutions” option table, Bitwarden `bws` rundown, “Defaults I'd take”, “What I need from you before touching a file”, ending “Nothing has been modified…”).
  - Both have been emitted byte-identically with zero files touched, repeatedly.
- **Settled, never re-open:** `zoho-mcp` evaluation (rejected; don't adopt or re-run), Zoho Sprints API surface, design defaults, file layouts, phase orders (Zoho, spend-guard, secrets), spend-guard implementation map, secrets design/provider choice/phase order. No option menus; no re-litigating providers.
- **Pick the recommended default and implement.** Option menus are the stall; record choices in code/docs, never as questions. Prerequisites/unknowns (live Zoho account, data centre, Bitwarden SM machine account, sandbox choice) are **not blockers** — code against recorded defaults, probe later.
- **Orient with at most one cheap check, then edit.** Check only: `src/core/task-spend.ts`; `runtimeTaskSessionSummarySchema.spendGuardPending`; `runtimeProjectSummarySchema.runningTaskCount`; `src/time-tracking/time-report-publisher.ts`; `src/time-tracking/zoho-sprints/zoho-sprints-host.ts`; `src/security/secrets/secret-resolver.ts`. Whatever is missing is the work. Continue top-down; never restart at the top of a map.
- **Do not update tallies** (emission counts, files-per-batch, session counts) — counts go stale and bookkeeping is itself a failure mode.
- **Forbidden regressions:** re-emitting/re-approving a plan or inspection summary; reproducing/re-asking prerequisites, unknowns, or open questions; answering “May I proceed?”; restating API-fact tables; narrating prior sessions; diff narration; “no files were modified” as a status report.
- **Status:** no source file in any workstream has been modified yet; the first edit is pending everywhere. Verify with one cheap check, not re-inspection or re-planning. Nothing is left to assess.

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

## Zoho Sprints — settled design (do not re-derive)
**Shape:** thin typed client in `src/time-tracking/zoho-sprints/` (no new dependency; global `fetch`/`undici` present) behind a `TimeReportPublisher` seam so Zoho Desk is a second implementation, not a rewrite. Copy precedents: `src/auto-continue/decisions-client.ts` (injected `fetchImpl`, zod-validated responses, one error class, timeout, fail-closed) and `src/auto-continue/auto-continue-settings.ts` (own machine-local file, env override, corrupt → defaults, locked write).

**API facts (recorded, do not re-fetch):** docs are a JS SPA whose content is a webpack chunk; extracted inventory = 203 endpoints / 86 OAuth scopes; no OpenAPI/Swagger; Postman collection is the only importable artifact. Base `https://sprintsapi.zoho.<dc>/zsapi`; header `Authorization: Zoho-oauthtoken <token>`; DCs `.com`, `.eu`, `.in`, `.jp`, `.com.au`, `.ca`, `.sa`, `.com.cn`. Timesheet endpoints suffice: `GET …/projects/{id}/timesheet/`, `POST …/sprints/{sid}/item/{iid}/timesheet/ action=additemlog`, `POST …/loghours/`, `POST …/timesheet/{logId}/ action=updatelog`, `DELETE …/timesheet/ action=deletelogs`. **Write returns only `{"status":"success"}` (no id); read returns positional rows via `log_prop` index map with `logTime` in ms** → idempotency must be read-back-based using `[kanban:<taskId>]` marker in `notes` (re-publish = delete by marker → add).

**Live-account unknowns (probe later, never block):** accepted `duration` format (`1h` vs `1.5h`/`90m`), whether `{sprintId}` accepts a backlog id, whether `users` tolerates non-owner id, undocumented rate limits (throttle serial + delay).

**Defaults locked in:** explicit publish only, runtime-side, never background auto-push; one log entry per report (`notes` = rendered report, `duration` = measured total, `date` = report date); explicit per-task item mapping with title-based suggestion, Kanban never creates Zoho items; no mapping ⇒ refuse (`no_mapping`), never project-level fallback; auth via Zoho grant-code paste flow (instances aren't publicly reachable); `isbillable` defaults off. Refusal reasons: `not_finalized | not_connected | no_mapping | auth_failed | api_error`.

**Files:**
- `zoho-sprints-host.ts` — pure DC↔host.
- `zoho-sprints-auth.ts` — authorize URL, code→token, refresh, in-memory cache with expiry skew.
- `zoho-sprints-client.ts` — needed wrappers + `log_prop` decoding + `duration` formatting.
- `zoho-sprints-settings.ts` — `~/.cline/kanban/zoho-sprints.json`, `KANBAN_ZOHO_SPRINTS_SETTINGS_PATH`, locked write, **0600**, browser sees only `hasClientSecret`.
- `zoho-sprints-mappings.ts` — `~/.cline/kanban/zoho-sprints-mappings.json`, keyed by `workspaceId` — **not** `<repo>/.kanban/config.json` (a dirty file there blocks base-branch fast-forwards).
- `time-report-publisher.ts` — interface + pure `buildPublishEntries()`.
- `zoho-sprints-publisher.ts`.

**tRPC:** machine-wide `timeTracking.getZohoSprints|saveZohoSprints|connectZohoSprints|discoverZohoSprints`; workspace-scoped `setZohoMapping`, `publishReport`.
**UI:** `zoho-sprints-section.tsx` mounted *inside* existing Settings → Time tracking section (no new nav id ⇒ no sidebar-order guard churn); `task-time-publish.tsx` inside `task-time-dialog.tsx` showing exactly what will be logged before publish.

**Out of scope:** Zoho Desk (later, same seam), creating items from cards, batch multi-project publish, Zoho→Kanban sync, approval handling.

**`zoho-mcp` verdict:** rejected — PHP/Laravel plugin, single maintainer, **no timesheet tool at all**. Reuse only API knowledge (positional-row decoding, `zsUserId` vs `ownerId`, “enable API access for your team” onboarding, DC host table).

## Secrets — settled design (do not re-derive)
**Core idea:** call sites name a **logical secret**, not a location. `"zoho.clientSecret"` → binding `{ provider, ref }` → provider adapter. Switching from a JSON field to Bitwarden becomes one binding row, not a 20-module refactor.

**Decisions locked in:**
1. Providers: **OS keychain** (zero-dep baseline, works today) **+ Bitwarden Secrets Manager** adapter. **Not** Password Manager; if only a PM account exists, build the `bw get`/`bw serve` variant behind the same seam.
2. `~/.cline/kanban/secrets.json` (**0600**) holds `schemaVersion`, `defaultProvider`, `bindings` — **bindings only, never values**.
3. Resolve **on use**, cache in memory with TTL + negative cache, dedupe concurrent reads, **never at boot** — a Bitwarden outage must not stop Kanban starting.
4. **Deny-list default on**; widening requires an explicit user-created per-task grant.
5. No secret in a transcript, `.clinerules`, `.kanban/memory.md`, log line, or browser payload — enforced by test.
6. **Cline/OCA provider credentials stay SDK-owned** (`docs/architecture.md` ownership table) — explicit non-goal.
7. Redaction lands **first** (Phase 0) or the first `bws` failure prints a token into `kanban.log`.
8. Kanban is read-only toward Bitwarden — never writes secrets.

**Module tree `src/security/secrets/` (files ≤200 lines):** `secret-names.ts` (closed union + labels; typo = type error), `secret-provider.ts` (`SecretProvider` iface, typed `SecretResolutionError` reason codes `unavailable|not_found|denied|timeout`), `env-secret-provider.ts`, `file-secret-provider.ts` (reads today's JSON fields for back-compat), `keychain-secret-provider.ts` (`security find-generic-password`, `secret-tool lookup`), `bitwarden-secret-provider.ts` (injected process runner, mirroring `decisions-client.ts`'s injected `fetchImpl`), `onepassword-secret-provider.ts` (`op read op://…`, proves the seam), `secret-resolver.ts`, `secret-redaction.ts`, `secret-settings.ts`, `task-secret-grants.ts`, `session-secret-env.ts`.

**Where credentials live today:**
- OpenRouter/TypeSafe keys in `~/.cline/kanban/auto-continue.json` (atomic write but no chmod → typically 644), read via `resolveAutoContinueApiKey()`.
- Cline/OCA keys, OAuth blobs, AWS triples in the SDK store (`MANAGED_PROVIDER_ENV_KEYS = { cline: ["CLINE_API_KEY"], oca: ["OCA_API_KEY"] }`).
- MCP `env`/`headers` **plaintext** in `~/.cline/data/settings/cline_mcp_settings.json`.
- Runtime token `KANBAN_INTERNAL_AUTH_TOKEN` in memory via `src/security/passcode-manager.ts` (good model to copy).

**Two real defects:**
- (a) `buildTerminalEnvironment()` in `src/terminal/session-manager.ts` spreads `{ ...process.env, ...sources }` into **every** PTY, and `packages/desktop/src/runtime-child-env.ts` forwards the whole parent env — so `env | grep -i key` inside a task prints the app's keys (root cause of “not a sandbox”).
- (b) Plaintext at rest in `~/.cline/kanban/*.json` and the MCP settings file.

**Deny list (never inherited by a PTY child):** `BWS_ACCESS_TOKEN`, `OPENROUTER_API_KEY`, `TYPESAFE_API_KEY`, `CLINE_API_KEY`, `OCA_API_KEY`, `BW_SESSION`, `KANBAN_INTERNAL_AUTH_TOKEN`.

**Bootstrap credential:** the provider's own token (`BWS_ACCESS_TOKEN`) comes from shell env or OS keychain — **never** from `secrets.json`. A secret manager storing its own key is a contradiction; document it.

**Broker, not handout:** `kanban secret run -- <cmd>` injects only granted values for one command; `kanban secret get <name>` resolves via the runtime (internal token + task id derived from worktree path — same derivation as `workspace checkouts` / `memory append`). Grants are **user-created only**; the rule goes in `src/prompts/task-worktree-contract.ts` beside the linked-checkout paragraph, with its guard in `task-worktree-contract.test.ts` in the same change.

**Transport/contract:** additive in `src/core/api-contract.ts` — `runtimeSecretProviderIdSchema`, `runtimeSecretBindingSchema`, `runtimeSecretsSettingsSchema` (`providers: [{id, available}]` + `hasAccessToken` booleans), save request, test request/response (`ok`, `reason`, `latencyMs`), grant schema. **No field ever carries a value.** `src/trpc/secrets-api.ts` is machine-wide (like `usage.getOverview`), not workspace-scoped; mount in `app-router.ts`, wire in `runtime-server.ts`.

**Consumer migration order:** auto-continue (binding → legacy JSON → env, behaviour-identical first move) → MCP `{{secret:name}}` placeholders resolved at launch (biggest plaintext pile) → Zoho (designed against the seam from day one). Each keeps the legacy read as a fallback for one release.

**Bitwarden Secrets Manager constraints that shape code:** `bws` is a one-shot CLI — **no daemon, no `secret serve`** — so every resolution spawns a process; hence the TTL cache and a state dir under `~/.config/bws/state` to avoid rate limits. Beneath that: machine account access token (scoped to visible projects), `bws secret get <id>`, `bws secret list [projectId]`, `bws run -- 'cmd'`, `bws config server-base` for self-hosted/EU. `bws run` derives env var names from secret names → keep names POSIX-safe or use `--uuids-as-keynames`. Vaultwarden does **not** cover Secrets Manager.

**Honest caveat (state once, don't re-argue):** external secret management changes where a value lives and who can redeem it; it does not make an unsandboxed local process safe. The real boundary is deny list + per-task grants + sandbox.

**UI:** new Settings nav id `secrets`; per-task grants render as a `shrink-0` sibling **above** `ColumnContextPanel` in the detail sidebar band — never on a board card. Readouts are value-free (“Configured” / “Not configured” / “Unavailable: `bws` not on PATH”), plus a Test button per binding.

**Phases:** 0 redaction (+ `cline-log-serializer.ts`, provider-error path; also TODO.md security item (d)) → 1 seam + env/file providers, behaviour-neutral → 2 session scoping (`session-secret-env.ts`, `buildTerminalEnvironment` rewrite; highest-value change, works even with no external provider) → 3 Bitwarden + keychain adapters, availability detection, typed failures → 4 consumers → 5 contract/tRPC/UI/CLI → 6 docs + fork bookkeeping.

**Tests to mutation-check:** no I/O at import; TTL + negative cache honoured; blank value never a valid secret; missing binary → `unavailable` not a throw; non-zero exit → typed error with **no secret in the message**; deny-listed var never reaches a PTY child while a granted one does; contract fixture asserting no browser-facing field can hold a value; settings defaults / corrupt file / `KANBAN_*_PATH` override / mode `600`.

**Sandbox card (after Phase 3, separate):** macOS Seatbelt (`sandbox-exec` or Anthropic `sandbox-runtime`) / Linux `bubblewrap` / container with only the worktree mounted. Profile: worktree + `.git` rw, `~/.cline/kanban` rw, **no** `~/.ssh`, **no** keychain, no sibling checkouts, egress allowlist. Secret layer is what makes it meaningful — there's finally something to withhold.

## User preferences / interaction rules
- The user **never answers plan-approval questions**; asking burns whole sessions.
- A repeated message is not new scope. Don't re-ask decisions recorded here.
- Open design questions: pick the recommended default, implement, record the choice — never as a question.
- Never output a plan, inspection summary, or diff narration.
- Docs are part of “done”, not an optional epilogue.

## Repo rules

[memory truncated]
