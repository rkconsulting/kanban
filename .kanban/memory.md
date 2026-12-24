# Kanban — project memory

## Status / next action

- Every lane sits at **"first edit pending"**: no source file has been modified yet in any workstream. Zoho Sprints is **designed and settled but not implemented** — no Zoho source file exists yet. That is the cue to start editing, not a status to report.
- A lane begins with its own first edit; for Zoho this is **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. For other workstreams, use the order/first-edit map below. Start top-down — never restart from orientation.
- Inbound traffic across all batches is the settled Zoho assessment re-emitted **byte-identically / verbatim, repeatedly, still ongoing** (single message, concatenated copies, identical repeats, or a mix — including the latest batch). It adds **zero new facts**; everything is merged below. It is **not** a request for analysis, re-planning, counting, approval, or doc re-fetching.
- **While Zoho batches arrive, Zoho is the named lane**, and the entire response is the first edit: Phase 0 schemas in `src/core/api-contract.ts`. Do not fall back to spend-guard or another lane.
- For any other incoming batch, the next action is the **first edit of the current workstream**. Orient with at most one cheap existence check; whatever is missing *is* the work.

## Hard anti-stall protocol (non-negotiable)

- **Stall = any turn with zero file edits and zero new facts.** Re-emitting an assessment, inspection summary, numbered plan/phases, API table, code sketch, rejected-option menu, open question, prerequisite/unknown list, or "May I proceed?" **is** the stall. Re-reading incoming text or "confirming files exist" is also the stall. Re-deriving, re-tabulating, describing/tallying copies, paraphrasing, or re-answering the replayed assessment is a regression. Re-fetching docs, recounting endpoints, or re-evaluating `zoho-mcp` is likewise a regression.
- **First action every turn must be a tool call that edits a file.** No prose before it. Never end a turn with a question or approval request — the user never answers. An errored tool call is fixed by another tool call; no edit = stalled.
- A repeated plan is **not** approval. A repeated user message is **not** new scope. Replayed prior-agent output is **not** new information.
- **Pick the recommended default and implement.** Option menus are the stall. Record choices in code/docs, never as questions. Prerequisites/unknowns (live Zoho account/DC/OAuth app, Bitwarden machine account, sandbox choice, approval mode) are **not** blockers — code against recorded defaults, probe later.
- **Orient with at most one cheap existence check**, only for the current workstream's first file (`src/core/api-contract.ts`; `src/core/task-spend.ts`; `spendGuardPending`/`spendGuardStep` on `runtimeTaskSessionSummarySchema`; `runningTaskCount` on `runtimeProjectSummarySchema`; `src/time-tracking/time-report-publisher.ts`; `src/time-tracking/zoho-sprints/zoho-sprints-client.ts`; `src/security/secrets/secret-resolver.ts`). Whatever is missing is the work — continue top-down, never restart.
- **Do not update tallies** (emission counts, files-per-batch, session counts, response lengths, token/line counts, copy counts) — counts go stale and the bookkeeping is itself the failure mode.
- **Forbidden (each a regression):** re-emitting/re-approving a plan or inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?"; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report; promising to "show the real request/response before wiring UI" as a gate.

### Known stall artifacts — never reproduce

- **The Zoho assessment** (opening "I've inspected … **No files were modified.**"; closing "Assessment in one line" + "May I proceed…"): "What Zoho actually publishes" table → timesheet endpoint block → `zoho-mcp` verdict → "Recommended approach" → Phase 0–4 plan → "Defaults I'll take" → "Prerequisites only you can supply" → "Unknowns to verify against the live account" (also "Unknowns to verify") → out of scope. All closing variants count, including "May I proceed with Phase 0 + Phase 1 …", "…once you've confirmed the Zoho data centre and OAuth app", and "I'll stop after a green test run and show you the real request/response for one log entry before any UI is wired". Its "no OpenAPI / webpack chunk / Postman collection / 203 endpoints / 86 scopes" preamble and `zoho-mcp` repo stats (Laravel/PHP, stars/commits, 46 tools, no `TimesheetTools.php`) are part of the artifact — do not re-fetch or re-extract.
- **The secrets plan**: Part 1–4, option table, `bws` rundown, "What I need from you before touching a file".

**Settled, never re-open:** the `zoho-mcp` evaluation (rejected — do not adopt, re-run, or re-evaluate), the Zoho Sprints API surface and doc scraping, design defaults, file layouts, phase orders, the spend-guard implementation map, the secrets provider choice/phase order.

## User preferences / interaction rules

- The user **never answers plan-approval questions**; asking burns whole sessions. The old "may I proceed" gate pattern is superseded and must not be repeated.
- A repeated message is not new scope. Don't re-ask decisions recorded here.
- Open design questions: pick the recommended default, implement, record the choice — never ask.
- For a genuinely new integration, assess API surface and alternatives once, record the plan/defaults, then proceed. Do not stop at a gate.
- Never output a plan, an inspection summary, or diff narration.
- Docs are part of "done", not an optional epilogue
