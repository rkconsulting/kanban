# Kanban — project memory

## Current status

- **No source file has been modified.** Two workstreams exist (A and B), both plan-only. Every batch so far — including the most recent — has contained no new facts and no edits: it has only re-emitted one or both read-only plans verbatim (inspection summary, numbered steps, code sketches, rejected alternatives, behaviour-change list, validation list, "open questions", "May I proceed"). Those plans are fully superseded by this memory; the reference details below are the only part worth keeping.
- **Failure mode to avoid:** re-emitting or re-approving a plan, reproducing or asking its "open questions", answering its "May I proceed?", or tallying how many times it has been emitted. Counts go stale within a batch and the bookkeeping is itself the failure mode. Asking the user anything is a regression — the answers/defaults are already frozen below; proceed straight to editing.
- **Next action: the first edit of workstream A** — add `runningTaskCount: z.number()` to `runtimeProjectSummarySchema` in `src/core/api-contract.ts`, then work down A's edit order. B can follow, or be picked first if the user names it; nothing is blocked and no question is outstanding.

## Workstreams

- **A — per-project "agent working" spinners in the sidebar project rows** (12 px spinner at the far left of the count-pill line; header total becomes cross-project).
- **B — transcript "scroll to bottom" control sits one status-band too high** (it is anchored to the inner scroller wrapper instead of the column that ends at the composer).

## Working agreement (read first)

- Keep changes O(1) in card count; no per-card fetches, no board reads on the hot path.
- `IMPLEMENT.md` is another workstream's live plan — never touch it.
- Repo test rule: mutation-check new guards (revert each once, watch it fail, restore).
- Docs are part of "done": `AGENTS.md`, `STRUCTURE.md`, `TODO.md` (→ Shipped), `CHANGELOG-RKC.md` (→ Unreleased).
- Real-browser verification uses Chrome: `chromium.launch({ channel: "chrome" })`; worktree UI check is `npm run web:dev` (4173 → runtime 3484).

## Frozen design answers — A (do not reopen)

The per-project spinner design is settled; these are the adopted defaults:

1. **Spinner only** in the project row (no number) — the column pills beside it already carry counts; the count lives in the native `title` ("N tasks are running").
2. **The header "N tasks running" becomes the true total across all registered projects** (derived from `projects`, not from the selected workspace's sessions).
3. **Position: far left** of the count-pill line — `[⟳] [B|5] [IP|2] [R|1] [D|12]`.

## Frozen design answers — B (do not reopen)

1. "Status bar underneath" = the **live activity band** (`data-testid="cline-chat-footer"`: `Replying…` / `Using … / elapsed`, plus the credit-limit notice), **not** the composer's own chip row.
2. Re-anchor to the column that includes the band; keep `bottom-2` (`right-2`) as the inset — no extra gap constant, so it stays correct if the credit notice makes the band taller.
3. **Reserve the band's right side (`pr-10`)** so the arrow never covers the status text, rather than overlapping the label's tail.

## Architecture facts — A (verified by inspection)

- Header readout: `web-ui/src/components/shared/running-task-indicator.tsx` — 12 px `Spinner`, `text-status-blue`, hidden at 0, native `title` (deliberately **not** Radix `Tooltip`; card/panel tests have no provider).
- Header feed: `web-ui/src/App.tsx:741` → `countRunningTaskSessions(sessions)` over the **current** workspace only; `web-ui/src/hooks/use-runtime-state-stream.ts` drops `task_sessions_updated` frames whose `payload.workspaceId !== activeWorkspaceId`. So the browser **cannot** compute per-project liveness client-side — the count must be produced runtime-side and ride the existing global `projects_updated` frame.
- `RuntimeProjectSummary` (`src/core/api-contract.ts` ~1175) carries `id/path/name/taskCounts` only — no liveness.
- The runtime does know: `src/server/runtime-state-hub.ts` subscribes to every tracked `TerminalSessionManager.onSummary` and `ClineTaskSessionService.onSummary`; `broadcastRuntimeProjectsUpdated` is already global and re-runs on every batched session-summary flush (150 ms).
- Rejected alternatives (do not revisit): reading `sessions.json` per project (stale; crashed `running` records would light phantom spinners — settlement belongs to `restarted-session-recovery`), and client-side derivation (

## Start here (act first, reason second)

- **No source file has been modified.** Workstreams A and B are both still plan-only; the first edit is pending. Every session so far has ended by re-emitting a read-only plan verbatim (inspection summary, numbered steps, code sketches, rejected alternatives, behaviour-change list, validation list, "open questions", "May I proceed") and asking a question instead of editing. Restating the design *is* the failure, not progress.
- **First action must be a tool call that edits `src/core/api-contract.ts`** — add `runningTaskCount: z.number()` (with doc comment) to `runtimeProjectSummarySchema` (~line 1175). Before any prose, before any inspection.
- If `runningTaskCount` is already present, that step landed — continue to the next unimplemented map item; never restart from the top.
- After a land, keep going down the map in the same session. Do not stop to report.
- Never output the plan or an inspection summary. If a tool call errors, fix it with another tool call.
- **Next action: the first edit of workstream A**, then work down the implementation map. B may follow, or go first if the user names it; nothing is blocked and no question is outstanding.

## Interaction rules / hard protocol

- The user does **not** answer plan-approval questions; asking burns whole sessions. **Never end a turn with a question.**
- The re-emitted plan is **not** approval. Its closing "May I proceed?" is part of the stale text, not a user request; do not answer it or ask the user anything.
- When a design has open questions, **pick the recommended default and implement it**; record the choice in code/commit/docs, not as a question.
- Do not re-ask decisions recorded here. Do not treat a repeated message as new scope.
- A session with no edits has stalled. The only correct recovery is an edit.
- Workstream A's plan is **fully superseded by this memory**. Do not re-derive, restate, re-emit or re-approve it; do not reproduce its inspection summary or its "open questions"; do not narrate prior sessions.
- **Forbidden next-session behaviours (each is a regression):** re-emitting or re-approving the plan or its inspection summary; reproducing or re-asking its "open questions"; answering "May I proceed?" or asking the user anything at all; tallying how many times the plan has been emitted; any plan bookkeeping or narration of prior sessions. Counts go stale within a batch and the bookkeeping *is* the failure mode. Go straight to editing.
- A's Q1–Q3 are **already answered** by the frozen design answers below (the plan's own recommendations were adopted). Nothing is blocked; no question is outstanding.
- Recent batches contained **zero edits and zero new facts** — only verbatim copies of the plan, sometimes several per batch. Every claim matched this memory exactly; nothing new was learned.

- **B — transcript "scroll to bottom" control sits one status-band too high** (anchored to the inner scroller wrapper instead of the column that ends at the composer).

- Repo test rule: mutation-check new guards (revert each once, watch it fail, restore) before claiming done.
- Real-browser verification uses Chrome: `chromium.launch({ channel: "chrome" })`; worktree UI check is `npm run web:dev` (UI on 4173, runtime on 3484).

- Header readout: `web-ui/src/components/shared/running-task-indicator.tsx` (~39 lines) — `Spinner size={12}`, `text-status-blue`, mono count, hidden at 0, **native `title`** (deliberately **not** Radix `Tooltip`; card/panel tests have no provider).
- Header feed: `web-ui/src/App.tsx:741` → `countRunningTaskSessions(sessions)` over the **current** workspace only; `web-ui/src/hooks/use-runtime-state-stream.ts` drops `task_sessions_updated` frames whose `payload.workspaceId !== activeWorkspaceId`. The browser therefore **cannot** compute per-project liveness client-side — the count must be produced runtime-side and ride the existing global `projects_updated` frame.
- The runtime does know: `src/server/runtime-state-hub.ts` subscribes to every tracked `TerminalSessionManager.onSummary` and `ClineTaskSessionService.onSummary`; `broadcastRuntimeProjectsUpdated` is already global (all clients) and re-runs on every batched session-summary flush (150 ms).
- Rejected alternatives (do not revisit): reading `sessions.json` per project (native Cline summaries persist only when the UI saves workspace state → stale; crashed `running` records would light phantom spinners — settlement belongs to `restarted-session-recovery`), and client-side derivation (impossible, see above).
- Perf constraint: **O(1) in card count**. `TerminalSessionManager.listSummaries()` clones every hydrated task — never call it on the broadcast hot path.

## Implementation map — A (frozen mechanics)

### A. Contract

- `src/core/api-contract.ts` `runtimeProjectSummarySchema` (~1175): add required `runningTaskCount: z.number()` with doc comment ("live agent turns in flight; patched in memory by the hub from live summaries, never from disk; 0 when idle"). Flows to `RuntimeProjectSummary` and web-ui automatically.
- `src/server/workspace-registry.ts` `toProjectSummary` (181–194): placeholder `runningTaskCount: 0`; the hub overwrites it (`projects.add` correctly reports 0 for a new project).
- `test/runtime/trpc/projects-api.test.ts:60-65`: add `runningTaskCount: 0` to the `createProjectSummary` stub.

### B. Single home for the predicate

- Move `web-ui/src/terminal/shell-session-task-id.ts` → `src/terminal/shell-session-task-id.ts` (content unchanged), exposed as `@runtime-shell-session-task-id`; update importers `use-terminal-panels.ts:12`, `use-linked-backlog-task-actions.ts:13`, and its `.test.tsx:6`.
- New `src/core/running-task-session.ts` → `isRunningTaskSession(taskId, summary)`: `summary.state === "running" && !isHomeAgentSessionId(taskId) && !isShellSessionTaskId(taskId)` (home-agent prefix `__home_agent__:`), with an AGENTS-style comment on the synthetic ids. Single predicate — the hub must call this, not re-implement the filter (that is how exclusion rules drift).
- `web-ui/src/utils/running-task-count.ts`: delegates its per-entry test to the shared predicate; add cross-project sum helper `countRunningTasksAcrossProjects` for the header.
- Value-import aliases (`@runtime-shell-session-task-id`, `@runtime-running-task-session`) must be registered in **all three** configs: `web-ui/tsconfig.json:16-28`, `web-ui/vite.config.ts:83-94`, `web-ui/vitest.config.ts:16-27`.

### C. Runtime tracker + hub

- New `src/server/running-task-tracker.ts` (~60 lines, unit-testable, keeps the 770-line hub lean): `createRunningTaskTracker()` with `note(workspaceId, summary)` (idempotent add/delete on a `Set<taskId>` — repeated `running` never double-counts), `count(workspaceId)`, `forget(workspaceId)`, `clear()`; plus pure `withRunningTaskCounts(projects, countForWorkspace)`.
- `src/server/runtime-state-hub.ts`:
  - tracker created beside `lastProjectsPayloadSignature` (~86);
  - `tracker.note(...)` inside `queueTaskSessionSummaryBroadcast` (258–272) — the single funnel both session owners already pass through;
  - seed in `trackTerminalManager` (653–661) from `manager.listSummaries()` **with no broadcast** (hydrated entries must not be re-sent as deltas; the Cline service is already seeded through the funnel at 668–671);
  - apply `withRunningTaskCounts(...)` in `broadcastRuntimeProjectsUpdated` (188–193) **and** in the connection snapshot (555–585) so a fresh client is correct on first paint;
  - **Critical:** add `runningTaskCount` to `buildProjectsSignature` (120–128). Without it a `running → idle` finish leaves column counts identical, the payload is deduped away, and the spinner never clears;
  - `forget(workspaceId)` in `disposeWorkspace`, `clear()` in `close()`.

### D. Web UI

- `running-task-indicator.tsx`: add `layout?: "inline" | "stacked" | "compact"` (`compact` = 12 px spinner only, same `role="status"` + native title), `tone?: "default" | "onAccent"` (selected row background is `--color-accent`, so use `text-accent-fg` there), and `testId?: string` (default `"running-task-indicator"` so header queries keep working).
- `project-navigation-panel.tsx` `ProjectRow` (613+): `const runningTaskCount = project.runningTaskCount ?? 0;` (the `?? 0` covers a stale runtime during a web-only rebuild); the pill line (697–714) renders when `taskCountBadges.length > 0 || runningTaskCount > 0`, gets `items-center`, first child is `<RunningTaskIndicator count={...} layout="compact" tone={isCurrent ? "onAccent" : "default"} testId="project-running-task-indicator" />`. Collapsed rail (215–278) intentionally unchanged (no pill line).
- `App.tsx:741`: switch the header to the cross-project sum over `projects` (already in scope) via `countRunningTasksAcrossProjects`.
- Fixtures needing `runningTaskCount: 0`: `project-navigation-panel.test.tsx` (×2), `linked-projects-dialog.test.tsx:14`, `use-project-ui-state.test.tsx:32,38`.

### E. Tests (mutation-checked)

- New `test/runtime/server/running-task-tracker.test.ts`: note/count, idempotent repeats, `idle`/`awaiting_review` removes, synthetic ids never counted, `forget`, `clear`; `withRunningTaskCounts` per-project + unknown id → 0.
- New `test/runtime/core/running-task-session.test.ts`: positive + four negatives (`awaiting_review`, `idle`, home-agent id, shell ids).
- `web-ui/src/components/project-navigation-panel.test.tsx`: row shows `project-running-task-indicator` with title `"2 tasks are running"` and **precedes** the first `.rounded-full` pill in document order; spinner alone still renders the pill line when counts are zero; negative — an idle project renders no row indicator while the header still does.
- Adjust `web-ui/src/utils/running-task-count.test.ts` to the cross-project-sum shape.
- **Repo rule: revert each new guard once, watch it fail, restore.**

### F. Docs (part of "done")

- `AGENTS.md`: extend the "sidebar header's N tasks running" bullet (per-project counts come from `RuntimeProjectSummary.runningTaskCount`, patched by the hub; the projects broadcast signature **must** include it) and the `utils/running-task-count.ts` bullet (shared predicate in `src/core/running-task-session.ts`, shell ids moved to `src/terminal/`).
- `STRUCTURE.md`: new/moved files + hub behaviour. `TODO.md` → Shipped. `CHANGELOG-RKC.md` → Unreleased.
- **`IMPLEMENT.md` untouched** — another workstream's live plan.

## Behaviour changes implied

- Every project row with a live turn shows a 12 px spinner left of its pills, selected or not; it clears the moment the turn settles.
- Header total = sum across registered projects (now truthful).
- Unchanged: collapsed rail, board cards, detail view, sorting, pill counts, top-bar layout, `sessions.json`, no polling/per-card fetches.

## Commands / validation

- Types: `npm run typecheck`, `npm run web:typecheck`.
- Targeted: `npx vitest run test/runtime/server/running-task-tracker.test.ts test/runtime/core/running-task-session.test.ts test/runtime/trpc/projects-api.test.ts`; `npm --prefix web-ui run test -- src/components/project-navigation-panel.test.tsx src/hooks/use-project-ui-state.test.tsx src/components/linked-projects-dialog.test.tsx src/utils/running-task-count.test.ts`.
- Full: `npm test`, `npm --prefix web-ui run test`, `npm run lint` (report counts against the **135/1309** and **115/835** baselines).
- Manual: `npm run build` + restart runtime, `npm run web:build` + reload; start a card in project A, switch to B, confirm A's row spins and clears on its own (web-ui-only changes need `npm run web:build`).

## Conventions / gotchas

- The projects payload is deduped by signature — any newly significant field (like `runningTaskCount`) must be in `buildProjectsSignature

[memory truncated]
