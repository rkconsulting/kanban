# Kanban project memory

## Working with this user
- Plan first on feature work: inspect the codebase, present a concrete implementation plan, stop for explicit approval before any write tool or file edit. The user says when to implement.
- Expect design input beyond the literal ask: sketch what else belongs in a feature, then converge; don't implement extras unasked.
- Prefers reading real seams (registries, prompt-injection paths, state files) over guessing; plans should name exact files, line refs and invariants.
- End plans by listing behaviour changes needing an explicit yes/no, and numbered confirm questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then Phase 1.
- Answers arrive as short directives ("yes", "do X"). Once the user has spoken, implement rather than re-planning.
- **Never commit or push without an explicit go-ahead.** Ask, then leave the branch untouched if the user wants to verify visually first.

## Current session state — READ THIS FIRST
- **Restart persistence is SHIPPED on this branch.** A Ctrl-C restart no longer moves open cards to Done; it settles live sessions and leaves the board and worktrees untouched. See *Restart behaviour* below.
- All four design points were approved and implemented, tested (runtime 978 + web 658 + integration) and documented: `idle` + restart note, Resume Session button, startup crash settle, auto-continue seed-on-load. Do not re-derive or re-send that plan.
- `idle` + `warningMessage` was chosen over a new `suspended` state (no contract/UI blast radius). `interrupted` stays reserved for deliberate stops.
- If a later session touches shutdown, read this section plus `STRUCTURE.md` *Shutdown & restart settlement* first.
- **Pending, uncommitted (worktree `1f563`, branch `rkc-custom`):** collapsed `column-context-panel` layout fix + regression test + doc updates (`AGENTS.md`), green on web-ui typecheck, ~650 web tests and biome. Awaiting the user's commit/push decision — do not re-diagnose or re-emit the long write-up; just act when told.
- **Repeated-message gotcha (recurs):** the same assistant message can appear many identical times in one activity batch. Those copies are re-emissions, not new work — no files changed. Treat them once; never restate them.
- **Stale-plan gotcha:** the pre-approval restart plan text (root-cause trace through `shutdown-coordinator.ts`, `persistInterruptedSessions`, `moveTaskToTrash`, `collectWorkColumnTaskIds`, `cleanupInterruptedTaskWorktrees`, phases 1–3, confirm questions 1–4) keeps reappearing in logs. Those copies are re-emissions of an already-answered plan: **no files were modified by them**. Never act on that plan or its line refs; if you find such code in the tree, it is a regression. Don't restate it; if the user reopens the topic, verify current code and report deltas.

## Repo & architecture
- Kanban (research preview, Apache-2.0, `cline/kanban`): long-lived local Node runtime + browser control client for running many CLI coding agents in parallel. Each card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Layout: `src/` runtime (CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` React + Vite, `packages/desktop/`, `test/` vitest, `docs/`, `.plan/` active plans + change context, `scripts/` build/dev/dogfood. `docs/` holds only `architecture.md` + `README.md`.
- Entry point `src/cli.ts`; there is no `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory*.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- `src/memory/` contains only `project-memory-*` modules (`paths`, `store`, `prompt`, `injection`, `archive`, `consolidation`, `scheduler`, `settings`, `commit`); global-memory command/store code lives elsewhere (e.g. `src/commands/memory-global.ts`).
- Read before nontrivial work: `STRUCTURE.md` (architecture, SDK boundary, shutdown invariants, task worktrees), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md`. `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`, `.plan/` exist only in this fork; upstream has `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` + its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated), active track on top ("Current track: none." when idle). Its open item "a card that stops because the runtime died has no state of its own" is shipped (`idle` + note); future ideas live under *Future improvements*.
- `IMPLEMENT.md` holds active implementation design; idle it reads "No active implementation task." Records the sandbox-escape incident behind the task-worktree contract.
- SDK boundary: only `src/cline-sdk/` may import `@clinebot/*`, via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import the SDK; LLM passes go through `runSdkOneShotCompletion` in `sdk-provider-boundary.ts` (project consolidation, archive digest, global consolidation, distill).
- `src/core/api-contract.ts` holds shared zod schemas + inferred types (`runtimeTaskSessionSummarySchema`, global-memory + archive schemas, job skip reasons, start-session request incl. `resume`); runtime and web-ui share those types.
- Session summaries persist per workspace in `sessions.json` under the project state; `mutateWorkspaceState` (`src/state/workspace-state.ts:905`) takes the state lock and needs no `expectedRevision` (avoids `WorkspaceStateConflictError` vs. concurrent browser saves).
- `web-ui` hooks of note: `use-task-sessions.ts`, `use-board-interactions.ts` (`:481-507` maps `state === "interrupted"` → card to Done), `use-auto-continue.ts` (`FINISHED_TURN_STATES` includes `idle`/`awaiting_review`; `seenRunningTaskIdsRef` gates nudges to turns this app run saw running, hydrated finished turns are adopted), `use-review-auto-actions.ts` (evaluates on mount / metadata arrival).
- New detail-panel buttons go in `web-ui/src/components/detail-panels/task-action-row.tsx` (documented home; holds Resume Session).

## Web UI build & dev workflow (common trap)
- The runtime serves the **built** bundle, not sources: `src/server/assets.ts` → `getWebUiDir()` resolves `web-ui/dist` (or `dist/web-ui` when packaged).
- A task worktree has no `web-ui/dist`, and the user's running runtime/`npm run dev` uses their main checkout. So an uncommitted UI edit is invisible — "the fix did nothing" is usually a stale bundle, not a bad fix.
- Verify without committing: `npm run web:dev` **inside the task worktree**, open the Vite port (4173; set `KANBAN_RUNTIME_PORT` if the runtime isn't on 3484), and confirm via the dev server source (e.g. fetch the `.tsx` URL). Proper fix path: push the branch, `npm run web:build` in the checkout, reload.
- Kill throwaway probe servers when done; scratch probe scripts go in `/tmp`, never committed.

## Layout debugging
- Collapsed detail panel bug pattern: in a column flex parent the panel root needs `flex: 1 1 auto` and the inner scroller `flex: 1 1 0`; otherwise the scroller collapses to its padding (~16px) — the "weird half line of text at the top" clipped by `overflow: hidden`. `linked-checkouts-section.tsx` must be `shrink-0`.
- jsdom can only assert inline styles; to measure real layout use Playwright with `channel: "chrome"` and assert element heights. This trick is recorded in `AGENTS.md`.
- Analysing the collapsed/cramped panel? Suspect missing flex on the panel root before suspecting content.

## Memory layers
- **Global memory** (`~/.cline/kanban/global-memory.md`): thinnest, machine-wide layer; project shorthand table + cross-project relations + machine conventions. Not a wiki; never committed.
- **Project memory** (`<repo>/.kanban/memory.md`, committed): per-repo distilled knowledge.
- **`.clinerules`**: produced only by an explicit, review-first distill action.
- Single injection seam: `resolveSessionMemoryInjection(repoPath)` composes global then project memory into one system-prompt block, with prompt-prefix fallback; used by task sessions and home-sidebar sessions. It reads the main repo root, not the task worktree, so worktrees see current memory.
- Invariants: never project-specific detail in global memory; never machine paths in project memory or `.clinerules`; never secrets/tokens/raw transcripts.

## Global memory — requested direction (in progress)
- Goal: a model reading a user message that merely mentions another project should instantly resolve it from global memory, with no clarifying question.
- Must-learn facts (priority order): project shorthand/aliases → cross-project relations → machine conventions.

## Restart behaviour (shipped)
- A runtime restart is **not** a session death. `shutdown-coordinator.ts` stops live sessions and persists only their settled summaries: no board write, no trash move, no worktree deletion.
- One rule, `src/terminal/session-summary-settlement.ts` (`settleRestartedSessionSummary` + the restart note text, shared by shutdown and startup recovery): `running` -> `idle` (+ `pid`/`reviewReason` cleared, `warningMessage` restart note, agentId/cwd/usage/checkpoints preserved), `awaiting_review` kept with pid cleared, everything else untouched and returned by identity (so a second pass never rewrites the record).
- `TerminalSessionManager.settleSessionsForShutdown()` sits beside `markInterruptedAndStopAll()` (kept for deliberate teardown); it stops the PTY without the `interrupted` flag and sets `entry.shuttingDown` so the async exit report cannot rewrite the summary.
- `interrupted` remains the board's "session is gone -> card to Done" signal (`use-board-interactions.ts`). Only `stopTaskSession`/`abortTaskSession` and project removal may write it.
- Crash defence (SIGKILL leaves a stale `running`): `src/server/restarted-session-recovery.ts` settles a hydrated `running` record at startup via `mutateWorkspaceState`; `workspace-registry.ts` ensures the terminal manager before loading a snapshot so the bumped revision reaches the client.
- `--skip-shutdown-cleanup` (dogfood/dev) now only skips that settle, so a second instance cannot rewrite a live one's sessions; the flag no longer guards destructive behaviour because there is none. Stays in `scripts/dogfood.mjs` / `scripts/dev-full.mjs`.
- Board card: the in-progress spinner means "running" only; resting cards show a muted `CirclePause`.
- `Resume Session` (shared action row) reopens a session in place: `startTaskSession(task, { resume: true })` -> Cline `resumeFromPersistence` / PTY `--continue`, no kickoff prompt, card stays put; `prepareAgentLaunch` skips prompt+memory injection on a resume, and the turn checkpoint is skipped. `resumeFromTrash` is named `resumeSession` in the launch path.
- Worktrees are now reclaimed when a card is moved to Done (`cleanupTaskWorkspace`), not at exit.
- Behaviour consequence: review cards survive restarts, so an `autoReviewEnabled` card can resume its automatic commit/PR (and auto-move to Done) on load — intended.
