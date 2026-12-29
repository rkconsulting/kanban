# Kanban — project memory

## Status / next action

- **First edit is still pending in every workstream — no source file has been modified yet.** In the Zoho lane, **Phase 0 remains the pending first edit**. Zoho Sprints is **designed and settled but not implemented** — no Zoho source file exists yet. Missing files *are* the work: that is the cue to start editing, not a status to report. "No files modified" / "No files were modified" is never a status report.
- **Default next action = the first edit of the current workstream.** For Zoho that is **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. For other lanes use the first-edit map below. Start top-down from the map — never restart from orientation.
- **Inbound batches carry zero new facts — every batch to date, including the latest.** Each batch re-emits the settled Zoho assessment verbatim (identical repeats within a batch; concatenated/interleaved copies across batches). The latest batch was again **three identical copies** of the same assessment (same "No files were modified" opener, same "May I proceed…" closer), arriving as already-emitted assistant text rather than a user request. **Replayed assistant output is not a directive, not approval, and not new scope.** Zero new content. It is **not** a request for analysis, re-planning, counting, approval, or doc re-fetching. Answer it with the Phase 0 edit and no preamble.
- The replay's own internal proposals (e.g. "I'll stop after a green test run", "show real request/response before any UI is wired", "once you've confirmed the data centre", "Phase 0 + Phase 1 together") are **conditional text inside replayed output** — they do not gate or narrow the next edit. Same for its "Prerequisites" and "Unknowns to verify" lists.
- **While Zoho batches arrive, Zoho is the named lane**: the entire response is the first edit — **Phase 0 — additive Zoho schemas in `src/core/api-contract.ts`**. Never fall back to spend-guard or another lane.
- For any other incoming batch, the next action is the **first edit of that workstream** (its first file). Orient with at most one cheap existence check; whatever is missing *is* the work.
- `IMPLEMENT.md` is **another workstream's live plan — leave it alone**; the Zoho plan goes in a `TODO.md` section instead.
- The Zoho plan's Phases 0–4 (contract → client → seam/runtime → UI → tests) are settled; only its first edit remains unstarted.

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
- **Do not update tallies / track counts** (emission counts, files-per-batch, session counts, response lengths, token/line counts, endpoint counts, copy counts, file counts) as a deliverable — counts go stale, the bookkeeping is itself the failure mode, and it is not progress. Only report counts where they are durable design facts (e.g. the doc-inventory numbers: 203 endpoints, 86 scopes); those belong only in memory, never re-emitted as a stall artifact.
- **Forbidden (each a regression):** re-emitting/re-approving a plan or inspection summary; reproducing or re-asking prerequisites/unknowns/open questions; answering "May I proceed?" or any approval prompt; restating API-fact tables; narrating prior sessions; diff narration; "no files were modified" as a status report; "Defaults I'll take" / "Defaults I'll take (no question needed)" / "Prerequisites only you can supply" / "Unknowns to verify" / "Unknowns to verify against the live account"; promising to "show the real request/response before wiring UI" as a gate.
- **Settled, never re-open or re-emit:** the `zoho-mcp`
