# Kanban project memory

## Working with this user
- Plan first on feature work: inspect the codebase, present a concrete implementation plan, and stop for explicit approval before any write tool or file edit. The user says when to implement.
- Expects design input beyond the literal ask: sketch what else belongs in a feature, then converge on the plan; don't implement extras unasked.
- Prefers reading real seams (registries, prompt-injection paths, state files) over guessing; plans should name exact files and invariants.
- End plans by listing behaviour changes needing an explicit yes/no. The user answers numbered questions; do not start work until they do.
- Don't re-post a plan repeatedly if no reply arrives — one presentation, then wait.

## Repo & architecture
- Kanban (research preview, Apache-2.0, `cline/kanban`): long-lived local Node runtime + browser control client for running many CLI coding agents in parallel. Each card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Top level: `src/` runtime (CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` React + Vite, `packages/desktop/`, `test/` vitest, `docs/`, `.plan/` active plans + change context, `scripts/` build/dev/dogfood. `docs/` holds only `architecture.md` + `README.md`.
- Entry point is `src/cli.ts`; there is no `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory.ts`, `memory-project.ts`, `memory-global.ts`, `memory-archive.ts`, `memory-shared.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- `src/memory/` contains only `project-memory-*` modules (`paths`, `store`, `prompt`, `injection`, `archive`, `consolidation`, `scheduler`, `settings`, `commit`); global-memory command/store code lives elsewhere (e.g. `src/commands/memory-global.ts`).
- Read before nontrivial work: `STRUCTURE.md` (architecture, SDK boundary, shutdown + worktree invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md`. `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`, `.plan/` exist only in this fork; upstream has `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` + its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated), active track on top ("Current track: none." when idle). Read before proposing rework.
- `IMPLEMENT.md` holds active implementation design; idle it reads "No active implementation task." Records the sandbox-escape incident behind the task-worktree contract.
- SDK boundary: only `src/cline-sdk/` may import `@clinebot/*`, via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import the SDK; LLM passes go through `runSdkOneShotCompletion` in `sdk-provider-boundary.ts` (project consolidation, archive digest, global consolidation, distill).
- `src/core/api-contract.ts` holds shared zod schemas + inferred types (`runtimeTaskSessionSummarySchema`, global-memory + archive schemas, job skip reasons); runtime and web-ui share those types.
- Session lifecycle lives in `src/terminal/session-manager.ts` (PTY/session records, `markInterruptedAndStopAll`, hydrate-from-record) and `src/server/shutdown-coordinator.ts` (graceful shutdown orchestration). `web-ui/src/hooks/use-board-interactions.ts` mirrors some session-state→board semantics client-side, so a state change must be made in both places.
- `runtime-api.ts` (`src/trpc/`) is the seam for start-task requests; `workspace-registry.ts` + `workspace-state.ts`/`mutateWorkspaceState` are the locked-write seam for `sessions.json`-style state.

## Memory layers
- **Global memory** (`~/.cline/kanban/global-memory.md`): thinnest, machine-wide layer; project shorthand table + cross-project relations + machine conventions. Not a wiki; never committed.
- **Project memory** (`<repo>/.kanban/memory.md`, committed): per-repo distilled knowledge.
- **`.clinerules`**: produced only by an explicit, review-first distill action.
- Single injection seam: `resolveSessionMemoryInjection(repoPath)` composes global then project memory into one system-prompt block, with prompt-prefix fallback; used by task sessions and home-sidebar sessions. It reads the main repo root, not the task worktree, so worktrees see current memory.
- Invariants: never project-specific detail in global memory; never machine paths in project memory or `.clinerules`; never secrets/tokens/raw transcripts.

## Global memory — requested direction (in progress)
- Goal: a model reading a user message that merely mentions another project should instantly resolve it from global memory, with no clarifying question.
- Must-learn facts, priority order: project name/alias → absolute path → stack/purpose → how to run + test → notable gotchas. Shorthand table entries should be resolvable without the project open.
- Keep entries terse (one row per project); relations between projects go in a separate cross-project section.

## Session/restart redesign — PLANNED, NOT APPROVED
- State as of last activity: a full plan was presented five times with no user reply. **No files modified.** Do not start Phase 1 without explicit approval/answers.
- Reported bug: on Ctrl-C the runtime not only loses status, it rewrites the board — every card in `in_progress`/`review` is moved to Done (trash) and its worktree deleted, and `sessions[].state` is set to `interrupted`. Path: `graceful-shutdown` → `shutdown-coordinator.shutdownRuntimeServer()` → `markInterruptedAndStopAll()` → `collectShutdownInterruptedTaskIds`/`collectWorkColumnTaskIds` → `persistInterruptedSessions` (moveTaskToTrash) → `cleanupInterruptedTaskWorktrees`.
- Second copy of the same semantics in UI: `use-board-interactions.ts` treats `state === "interrupted"` as "session gone" → moves card to Done.
- Proposed invariant: **a restart never touches the board**; it only settles the live-session dimension.
  - `running` → `idle` (`pid: null`, `reviewReason: null`, other fields/usage/checkpoints preserved) + one-line `warningMessage` ("restarted while running — send a message to continue"); clears on next dispatch.
  - `awaiting_review` → preserved as-is. `failed`/`idle` untouched. No trash moves, no worktree deletion.
  - `interrupted` stays reserved for deliberate stops (Pause/Stop, project removal, `projects-api.ts`).
- Phase 1: new `settleSessionsForShutdown()` in `session-manager.ts` (stop PTYs without the `interrupted` flag, `shuttingDown` guard so the async exit handler can't rewrite the summary); new pure helper `src/terminal/session-summary-settlement.ts` shared by shutdown + startup settle; strip trash/worktree deletion from `shutdown-coordinator.ts`, replace `persistInterruptedSessions` with `persistSettledSessions` (board written back unchanged).
- Phase 2 (UI): spinner in `board-card.tsx` `renderStatusMarker()` only when `state === "running"` (muted pause glyph for idle/interrupted); new **Resume Session** button in `detail-panels/task-action-row.tsx` (the documented home for new buttons), disabled while live; `resume?: boolean` on the start request in `api-contract.ts`/`runtime-api.ts` → Cline `resumeFromPersistence: true`, PTY `--continue`/`--resume`; rename `resumeFromTrash` → `resumeSession` (rename only); keep transcript-clearing + kickoff-skip keyed on the old trash-resume flag; skip turn checkpoint when `resume`.
- Phase 3: defensive startup settle in `workspace-registry.ts` after `hydrateFromRecord` — settle stale hydrated `running` summaries via the same helper, persist through `mutateWorkspaceState` (lock, no `expectedRevision`, so no conflict error).
- Open questions pending user answers: (1) approve restart-never-touches-board; (2) `idle` + note vs. new `suspended` state (recommendation: `idle`, avoids zod/contract/state-machine/~10 test files); (3) include Phase 2 Resume button + Phase 3 startup settle; (4) seed auto-continue last-turn key on load so a restart doesn't re-nudge a finished turn.
- Behaviour changes to flag: review cards persist across restarts (auto-review may resume commit/PR on mount); auto-continue may nudge once per app start; shutdown no longer reclaims worktrees (Done-move path already calls `cleanupTaskWorkspace`).
- `--skip-shutdown-cleanup` stays (used by `scripts/dogfood.mjs`, `scripts/dev-full.mjs`): a second instance must not settle another instance's shared sessions. Existing test `runtime-state-stream.integration.test.ts` with that flag already asserts the desired default behaviour — it is the reference for the new default.
