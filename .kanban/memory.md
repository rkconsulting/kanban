# Kanban — project memory

## Anti-stall protocol
- **Stall = any turn with zero edits and zero new facts.** Re-emitting assessments, inspection summaries, numbered plans/phases, API tables, code sketches, rejected options, open questions, prerequisites/unknowns, or “May I proceed?” *is* the stall. Re-reading incoming text, confirming files exist, “confirming the shape” is also the stall.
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
**Shape:** thin typed client in `src/time-tracking/zoho-sprints/` (no new dependency; global `fetch`/`undici` present) behind a `TimeReportPublisher` seam so Zoho Desk is a second implementation, not a rewrite. Copy precedents: `src
