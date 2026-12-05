# Project Memory

## Repo overview

- Kanban (research preview, Apache-2.0, `cline/kanban`): local long-lived Node runtime + browser control client for running many CLI coding agents in parallel. Each task card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Top level: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React + Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context), `scripts/` (build/dev/dogfood).
- Entry point is `src/cli.ts` — there is **no** `src/cli/`. `src/` subdirs: `commands/` (`task.ts`, `memory.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- Read before nontrivial work: `STRUCTURE.md` (architecture, SDK boundary, shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md` (sandbox-escape incident behind the task-worktree contract; now also the active global-memory design). `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`, `.plan/` exist **only in this fork**; upstream tracks `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` and its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated). Read it before proposing rework — the feature may already exist.
- `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, and only via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import `@clinebot/*`.

## Dev commands

- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must pass before a PR. `npm run test:fast` also runs in the husky pre-commit hook.
- Task worktrees live at `~/.cline/worktrees/<shortid>/kanban` with `node_modules` and `dist` symlinked to the main checkout (`/Users/rob/dev/projects/kanban/...`), so no per-task installs.
- The 5-char task id in a worktree path attributes an SDK session (whose `cwd` is that path) back to its card — relied on by the planned transcript index.

## Session usage & cost

- SDK `usage` is scoped to **one agent run**, not the session: core builds a fresh agent runtime each turn, so `totalCost`/`totalInputTokens` restart at zero while `cost`/`inputTokens`/`outputTokens`/cache fields are per-call deltas. True session total only exists in core's `usageBySession` (persisted as `metadata.totalCost`) and is never emitted. `buildUsageSummaryPatch` in `src/cline-sdk/cline-event-adapter.ts` accumulates deltas; context size stays per-call `inputTokens`.
- Kanban never computes cost from a pricing table. `usage.totalCostUsd` stays `null` if the provider reports none; `components/shared/task-cost-pill.tsx` hides entirely rather than showing `$0.00` (sub-cent renders `<$0.01`). Every spend surface (board card, detail sidebar, chat composer) renders that one pill via `resolveTaskCostDisplay` (`web-ui/src/utils/task-cost.ts`) — same carried + session + auto-continue total everywhere.

## web-ui styling

- `web-ui/src/components/ui/cn.ts` is a plain `join`, **not** `tailwind-merge`: conflicting utilities resolve by stylesheet order, not class order. Never override a `Button` `size` preset with same-property classes (e.g. `px-*`); omit the conflicting class or pass no preset.

## API surface & session plumbing

- `src/core/api-contract.ts` holds shared zod schemas + inferred types: `runtimeTaskSessionSummarySchema` (`reportedGitStatus`, `latestTurnCheckpoint`, `previousTurnCheckpoint`), `runtimeWorkspaceStateResponseSchema` (`repoPath`, `statePath`, `git`, `board`, `sessions`, `revision`), `runtimeWorkspaceStateSaveRequestSchema` (`expectedRevision`), `…StateConflictResponseSchema` (`currentRevision`), project task-count / project-summary schemas, `runtimeTaskWorkspaceMetadataSchema` (`taskId`, `path`, `exists`). Anything crossing the runtime↔UI boundary belongs here, not ad-hoc types.
- `StartTaskSessionRequest` is **not** here; interface lives in `src/terminal/session-manager.ts` (`startTaskSession`, `restartRequest`, clone helper). Carries `cwd`, `workspacePath`, `baseRef`; consumed by `src/cline-sdk/cline-task-session-service.ts`.
- Session summaries persist through the workspace state save/notify path; `revision` + `expectedRevision` give optimistic concurrency (conflicts carry `currentRevision`).

## Prompt seams & memory injection

- Assembly order at session start: SDK/rules prompt → `resolveHomeAgentAppendSystemPrompt` (`src/prompts/append-system-prompt.ts`) → memory block (`resolveProjectMemoryInjection`, becoming one composed `resolveSessionMemoryInjection`: global → project) → worktree contract. New system-level rules belong at one of these seams.
- Exactly **two** injection seams; both must consume the same function so no adapter gets half the memory:
  - `src/cline-sdk/cline-task-session-service.ts` (system prompt at session start).
  - `src/terminal/agent-session-adapters.ts::prepareAgentLaunch` (per-adapter combine). Field today is `projectMemoryPrompt`; helpers `combineSystemPrompts` (appended system prompt) / `withMemoryPrefix` (prepend to user prompt, for adapters that cannot append one). `projectMemoryPrompt` sites ~48, 636, 766, 893, 1187, 1265, 1299, 1435, 1462, 1467; planned rename to `memoryPrompt`.

## Repo-local Kanban config (`.kanban/`)

- `src/memory/project-memory-paths.ts`: `PROJECT_MEMORY_DIR_NAME = ".kanban"`, `PROJECT_MEMORY_CONFIG_FILENAME = "config.json"`; memories live in versioned `<repo>/.kanban/memory.md`. Planned: also export `getRuntimeHomePath` + archive-state paths.
- `src/memory/` modules: `project-memory-{store,paths,settings,injection,prompt,scheduler,archive,consolidation,commit}.ts`.
- `project-memory-settings.ts` normalizes untrusted overrides (`normalizeProjectMemoryOverrides`) and **drops unknown/prompt keys** — new per-project settings (e.g. linked repos) must be added to that sanitizer or they are silently discarded. Credentials/prompt text never stored there.
- Job results are honest about *why nothing happened*: early exits return `skipped: runtimeProjectMemoryJobSkipReasonSchema` (`consolidation_disabled`, `compaction_disabled`, `no_archived_history`, `memory_empty`, `within_size_limit`, `memory_too_small`, `empty_result`, `not_a_git_repository`, …) on `runtimeProjectMemoryJobResponseSchema`. Manual compaction is **forced** (`{ force: true }`); the size budget only gates the automatic pass, and a forced pass still refuses an empty memory or one under `MANUAL_COMPACTION_MIN_BYTES`.
- Archive feed: `InMemoryClineMessageRepository.onTurnFinished` (adapter's `agent_end` stamp, deduped across SDK's double `run-finished`/`done`) → `archiveTurnCompletion`, one short entry per turn with the task-status trailer stripped.
- UI: `use-project-memory` toasts process count / skip reason / failure; `ProjectMemorySection` renders spinner, job name and `response.job` (background pass or last error). Never render a silent success — a no-op must look different from a dead button.
- Current archive behaviour (being replaced): active file truncated at 256 KB, and `clearArchive` deletes it after a successful consolidation pass (`project-memory-consolidation.ts:158`). Both make any consumption watermark unsound.

## Global memory (current track, phases 0–1)

- Goal: Kanban learns machine-local, Kanban-operational facts so a prompt naming another project resolves instantly — where projects live on disk, accepted shorthands (CBM = casabot-manager, CBP = casabot-processor), cross-project relations (manager often touched with processor; a project's frontend living inside another repo; MCP servers invoked through `mcpo`). Project memory stays repo-local and portable; global memory never duplicates it.
- Two layers:
  - **Layer A (derived, never stored)**: workspace index `~/.cline/kanban/workspaces/index.json` rendered as a project table (id, folder name, path). Only those three are derivable — never guess abbreviations from folder names. Index is pruned when a project disappears, so a rendered path cannot go stale.
  - **Layer B (curated/learned)**: `~/.cline/kanban/global-memory.md` — `## Project shorthands` table, cross-project relations, this-machine/Kanban operational facts. Shorthands live here as a parsed table, not a second store.
- Phase 0 — archive permanence: rotate/seal the active archive at 4 MB into `<taskId>~<n>.jsonl` instead of truncating; sealed files immutable; consumption tracked by per-workspace watermarks `{ file, entries }` stored **outside** the archive dir (so `listArchiveTaskIds` stays a plain readdir); `readArchiveEntriesSince(watermark, budget)`; consolidation persists watermarks after success and never deletes its input. Archive appends take a workspace-scoped lock; every global-memory write goes through `lockedFileSystem` (one file, many task agents).
- Phase 1 — identity + injection: `memory-text.ts` (`applyTemplate`/`boundText`/`shortenHomePath`), `global-memory-{paths,settings,store,directory,injection}.ts`, then `session-memory-injection.ts` composing global → project into **one** block consumed by both seams. `global-memory-settings.ts`: 8 KB default, 1–512 KB clamp. `global-memory-directory.ts` parses the shorthand table, resolves rows against the live index, drops dangling/duplicate shorthands, renders a grouped `~`-shortened table with truncation. `global-memory-injection.ts` renders the `# Global Memory` block: table reserved at 60 % of budget, notes after, `[path missing on disk]` markers, "this session is in …".
- Later phases (not this task): agent-writable `memory.global.*` tRPC + `kanban memory global alias|append`, `projects`; archive management (`stats`/`list`/`prune`/`compact` LLM digest/`export` + `archive-policy.json`, disabled by default); Settings → Memory UI (editor, budget with content vs rendered-block size, shorthand editor, archive block); global consolidation pass (5-min tick + manual, fresh-input gate, skip reasons); manual review-first distill into `.clinerules`; docs (`STRUCTURE.md`, `docs/architecture.md`, `AGENTS.md`, `README.md`).
- Next track — **search**: streaming scan over archives, memory files and a derived, rebuildable SDK transcript index at `~/.cline/kanban/search-index/`. Measured basis: 5 325 SDK sessions / 5.2 GB raw but ~2 % prose and ~14 % reasoning, so index text plus truncated tool heads only — no SQLite, no new dependency.
- Global features touching project resolution must respect the "never a project" rules below and key on the *owning* repo.

## Worktree path & creation plumbing

- `src/workspace/task-worktree-path.ts` owns layout constants (`KANBAN_RUNTIME_HOME_DIR_NAME = ".cline/kanban"`, `KANBAN_TASK_WORKTREES_HOME_DIR_NAME = ".cline/worktrees"`) and `buildTaskWorktreeDisplayPath(taskId, repoPath)` → `~/.cline/worktrees/<taskId>/<repoFolderLabel>`. Task ids normalized; rejected when empty or containing `/`, `\`, `..`.
- `src/workspace/task-worktree.ts` owns lifecycle: `ensureTaskWorktreeIfDoesntExist`, `deleteTaskWorktree`, `resolveTaskCwd`, `resolveTaskSessionWorktree`, `getTaskWorkspaceInfo`, `mirrorIgnoredPath` (symlinks ignored-but-needed paths), setup-lock (`removeTaskWorktreeSetupLock`) so an interrupted `git worktree add` recovers instead of failing "missing but already registered".
- "Second repo per task" consequence: a linked checkout would be a **sibling under `~/.cline/worktrees/<taskId>/`**, which path helpers and `isTaskWorktreePath` currently read as "another task's tree" — extend those helpers rather than inventing a new root.

## Task worktree sandbox & cross-repo requests

- Rules live in `src/prompts/task-worktree-contract.ts` (`buildTaskWorktreeContract({ worktreePath, repoPath, baseRef })`), appended to the system prompt **once at session start** by `cline-task-session-service.ts::startTaskSession` so it survives every turn. States: work only inside `request.cwd` (the task worktree), except paths Kanban names explicitly (e.g. the project memory file); never run `checkout`/`switch`/`reset`/`stash`/`clean` there; every other dir under `~/.cline/worktrees/` belongs to another task; publish via `git fetch origin` + `git push origin HEAD:refs/heads/<baseRef>`, and if rejected land the commit from a scratch checkout rather than re-pointing the worktree.
- Enforcement helpers: `src/workspace/path-sandbox.ts` (`isPathWithinRoot`, platform-aware) and `src/workspace/kanban-worktree-roots.ts` (`getTaskWorktreesRootPath`, `getReconcileWorktreesRootPath`, `isTaskWorktreePath`, `isKanbanWorktreePath`, `resolveOwningRepositoryPath`). The two Kanban-owned roots — `~/.cline/worktrees/<taskId>/<repo>` and `~/.cline/kanban/reconcile-worktrees/<id>` — are **never** projects; CLI commands run from them must resolve to the owning repo or they mint phantom project entries.
- Multi-repo reality: the user routinely asks for work spanning interrelated repos, which the contract forbids. Ad-hoc workaround: `git clone <target> tmp/<name>` inside the task worktree. **Gotcha: `tmp/` is NOT in this repo's `.gitignore`** (verified with `git check-ignore -v tmp`), so such a clone appears untracked, skews workspace-change/changed-file heuristics, and can be swept into a checkpoint commit. Add `tmp/` to `.gitignore` before relying on it.
- Better integrated path: Kanban's extra-tools channel. `cline-mcp-runtime-service.ts` (`createToolBundle()`) turns configured MCP servers into `SdkMcpTool[]`; `cline-session-runtime.ts` passes them as `localRuntime.extraTools` (setting `disableMcpSettingsTools: true` when non-empty). A Kanban-owned tool that material
