# Kanban project memory

## Working with this user
- Plan first on feature work: inspect the codebase, present a concrete implementation plan, stop for explicit approval before any write tool or file edit. The user says when to implement.
- Expect design input beyond the literal ask: sketch what else belongs in a feature, then converge; don't implement extras unasked.
- Prefers reading real seams (registries, prompt-injection paths, state files) over guessing; plans should name exact files, line refs and invariants.
- End plans by listing behaviour changes needing an explicit yes/no, and numbered confirm questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then Phase 1.
- Answers arrive as short directives ("yes", "do X"). Once the user has spoken, implement rather than re-planning.

## Current session state — READ THIS FIRST
- **The restart/shutdown plan has been delivered and re-sent verbatim well over 30 times across many sessions with zero user reply. Nothing edited in `src/` or `web-ui/`. None of the 4 confirm questions answered.**
- **Hard rule: do not re-explore the shutdown code path, do not re-derive the root cause, do not re-send the plan or the confirmation list.** Analysis and full plan are recorded below; treat as already delivered.
- If a session resumes with no answers: hold. At most one short question ("approve as proposed, or change X?"). Repetition is the failure mode; a single short prompt, or silence, is correct.
- Only exception: the user asks a new, specific question about it — then answer just that question.
- The latest activity batch again contained only verbatim re-sends of the same plan (nothing new to fold in); the lesson stays the rule above, not more analysis. Memory should not grow on each repeat.

## Repo & architecture
- Kanban (research preview, Apache-2.0, `cline/kanban`): long-lived local Node runtime + browser control client for running many CLI coding agents in parallel. Each card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Layout: `src/` runtime (CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` React + Vite, `packages/desktop/`, `test/` vitest, `docs/`, `.plan/` active plans + change context, `scripts/` build/dev/dogfood. `docs/` holds only `architecture.md` + `README.md`.
- Entry point `src/cli.ts`; there is no `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory*.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- `src/memory/` contains only `project-memory-*` modules (`paths`, `store`, `prompt`, `injection`, `archive`, `consolidation`, `scheduler`, `settings`, `commit`); global-memory command/store code lives elsewhere (e.g. `src/commands/memory-global.ts`).
- Read before nontrivial work: `STRUCTURE.md` (architecture, SDK boundary, shutdown invariants, task worktrees), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md`. `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`, `.plan/` exist only in this fork; upstream has `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` + its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated), active track on top ("Current track: none." when idle). It already carries the open item "a card that stops because the runtime died has no state of its own" — the restart plan closes it.
- `IMPLEMENT.md` holds active implementation design; idle it reads "No active implementation task." Records the sandbox-escape incident behind the task-worktree contract.
- SDK boundary: only `src/cline-sdk/` may import `@clinebot/*`, via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import the SDK; LLM passes go through `runSdkOneShotCompletion` in `sdk-provider-boundary.ts` (project consolidation, archive digest, global consolidation, distill).
- `src/core/api-contract.ts` holds shared zod schemas + inferred types (`runtimeTaskSessionSummarySchema`, global-memory + archive schemas, job skip reasons); runtime and web-ui share those types.
- Session summaries persist per workspace in `sessions.json` under the project state; `mutateWorkspaceState` (`src/state/workspace-state.ts:905`) takes the state lock and needs no `expectedRevision` (avoids `WorkspaceStateConflictError` vs. concurrent browser saves).
- `web-ui` hooks of note: `use-task-sessions.ts`, `use-board-interactions.ts` (`:481-507` maps `state === "interrupted"` → card to Done), `use-auto-continue.ts` (`FINISHED_TURN_STATES` includes `idle`/`awaiting_review`; in-memory `lastTurnKey` resets on reload), `use-review-auto-actions.ts` (evaluates on mount / metadata arrival).
- New detail-panel buttons go in `web-ui/src/components/detail-panels/task-action-row.tsx` (documented home).

## Memory layers
- **Global memory** (`~/.cline/kanban/global-memory.md`): thinnest, machine-wide layer; project shorthand table + cross-project relations + machine conventions. Not a wiki; never committed.
- **Project memory** (`<repo>/.kanban/memory.md`, committed): per-repo distilled knowledge.
- **`.clinerules`**: produced only by an explicit, review-first distill action.
- Single injection seam: `resolveSessionMemoryInjection(repoPath)` composes global then project memory into one system-prompt block, with prompt-prefix fallback; used by task sessions and home-sidebar sessions. It reads the main repo root, not the task worktree, so worktrees see current memory.
- Invariants: never project-specific detail in global memory; never machine paths in project memory or `.clinerules`; never secrets/tokens/raw transcripts.

## Global memory — requested direction (in progress)
- Goal: a model reading a user message that merely mentions another project should instantly resolve it from global memory, with no clarifying question.
- Must-learn facts (priority order): project shorthand/aliases → cross-project relations → machine conventions.

## Shutdown / restart behaviour (current code, by design — this is the bug)
- `SIGINT` → `src/core/graceful-shutdown.ts` → `shutdownRuntimeServer()` in `src/server/shutdown-coordinator.ts:163`:
  1. `listManagedWorkspaces()` → `terminalManager.markInterruptedAndStopAll()` (`session-manager.ts:954`).
  2. `collectShutdownInterruptedTaskIds()` (`:145`) = active `running`/`awaiting_review` sessions **plus** `collectWorkColumnTaskIds(state)` — every card in `in_progress`/`review` (`collectProjectWorktreeTaskIdsForRemoval`, `workspace-registry.ts:135`).
  3. `persistInterruptedSessions()` (`:56`) moves each to trash (Done) and writes `state = "interrupted"`.
  4. `cleanupInterruptedTaskWorktrees()` (`:96`) deletes their worktrees.
- Consequence: a clean restart moves all open cards to Done, destroys their worktrees, and running cards lose status. Two independent copies of this interpretation exist (coordinator + `use-board-interactions.ts:481-507`).
- `interrupted` is correct for deliberate stops (Pause/Stop, project removal — `workspace-registry.ts:306`, `projects-api.ts:197`); a runtime restart is not a session death.
- Second startup gap: `SIGKILL` leaves `running` in `sessions.json`, so the card spins forever (`board-card.tsx` `renderStatusMarker()`, :430-441, spins for any `in_progress` card).
- `--skip-shutdown-cleanup` (used in `scripts/dogfood.mjs`, `scripts/dev-full.mjs`) already produces the desired semantics, asserted by `test/integration/runtime-state-stream.integration.test.ts:1255`; the flag exists so a second runtime instance does not settle another instance's shared sessions.
- `test/integration/runtime-state-stream.integration.test.ts:1136` ("moves stale completed review cards to trash on shutdown") encodes the current behaviour — it is the assertion to replace, not a spec to preserve.

## Plan on file — restart must not touch the board (proposed, unanswered)
- Invariant: shutdown/startup settles only the live-session dimension; the board is untouched (no trash moves, no worktree deletion). `running` → `idle` with `pid: null`, `reviewReason: null`, everything else (agentId, cwd, usage/cost, checkpoints, hook activity) preserved, plus a one-line `warningMessage` restart note that renders in the composer and clears on next dispatch; `awaiting_review` stays; `failed`/`idle` untouched; `interrupted` reserved for deliberate stops.
- Phase 1 (the fix): new `settleSessionsForShutdown()` beside `markInterruptedAndStopAll()` in `src/terminal/session-manager.ts` (stop PTY without `interrupted`, `shuttingDown` flag so the async exit handler cannot rewrite the summary, emit settled summary immediately); new pure helper `src/terminal/session-summary-settlement.ts` (`settleRestartedSessionSummary` + note text) shared by shutdown and startup; `shutdown-coordinator.ts` drops `moveTaskToTrash` (:16), `collectWorkColumnTaskIds` (:159), the `collectProjectWorktreeTaskIdsForRemoval` import, `cleanupInterruptedTaskWorktrees` + `deleteTaskWorktree` import (:96-120), and replaces `persistInterruptedSessions` with `persistSettledSessions` (summaries only). Keep `removeTaskWorktreeSetupLock` cleanup.
- Phase 2 (UI): spinner only while `state === "running"`, `failed` keeps red alert, `idle`/`interrupted` get muted glyph (`CirclePause`, `text-text-tertiary`); new **Resume Session** button (`Play`) in `task-action-row.tsx`, disabled while live/handler missing; new `resume?: boolean` on the start request in `src/core/api-contract.ts` + `src/trpc/runtime-api.ts:229`. Cline path → `resumeFromPersistence: true` (empty prompt ⇒ `initialState: "idle"`, history hydrated, no turn dispatched — `cline-task-session-service.ts:486-492`); PTY path → existing `--continue`/`--resume` launch, with `StartTaskSessionRequest.resumeFromTrash` renamed to `resumeSession` (rename only, `session-manager.ts:79-96` + `agent-session-adapters.ts`, ~7 refs). Chat-clear (`broadcastTaskChatCleared`) and kickoff-skip stay keyed on the trash-resume case so in-place resume never wipes the transcript; skip the turn checkpoint when `resume` is set (`runtime-api.ts:250`).
- Phase 3 (crash defence): after `manager.hydrateFromRecord(...)` in `workspace-registry.ts:265-274`, settle hydrated `running` summaries through the same helper and persist via `mutateWorkspaceState`; one write at most, only when stale.
- Tests: rewrite `test/integration/shutdown-coordinator.integration.test.ts` (cards stay open, `running`→`idle`+note, `awaiting_review` preserved, no worktree deleted, unmanaged workspaces untouched); replace the `:1136` case in `runtime-state-stream.integration.test.ts` (`:1255` skip-flag case stays valid, flag now only skips the settle); add `test/runtime/terminal/session-summary-settlement.test.ts`, `settleSessionsForShutdown` behaviour (no `interrupted`, no auto-restart, exit handler ignored), startup settle, `resume: true` plumbing; web tests for resting in-progress marker, Resume enable/disable, auto-continue on hydrated summaries.
- Docs: `STRUCTURE.md` (Shutdown §61-83, Task worktrees §85-145, `interrupted` invariants), `AGENTS.md:171`, `DEVELOPMENT.md:51,72` (flag's job shrinks to "do not settle sessions"), `TODO.md`, plus a project-memory note.
- Recommended over a dedicated `suspended` state: reusing `idle` + note avoids touching the zod contract, state machine, board card, terminal status tags, decision gates and ~10 test files; `suspended` still offered as the explicit alternative.
- Accepted side effects to document: auto-review cards can resume automatic commit/PR (then auto-move to Done) after a restart; auto-continue may nudge once per app start unless the seed-turn-key-on-load tweak is included; shutdown no longer reclaims worktrees (Done-move path already calls `cleanupTaskWorkspace`).
- Open confirmations (unchanged, still unanswered): (1) approve "restart never touches the board" + settle to `idle`; (2) `idle`+note vs. `suspended`; (3) include Resume Session button + startup settle; (4) include the auto-continue seed-on-load tweak.
