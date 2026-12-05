# Project Memory

## Repo overview

- Kanban (research preview, Apache-2.0, `cline/kanban`): local long-lived Node runtime + browser control client for running many CLI coding agents in parallel. Each task card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Top level: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React + Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context), `scripts/` (build/dev/dogfood).
- `src/` layout (entry `src/cli.ts`; no `src/cli/` dir): `commands/` (`task.ts`, `memory.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- Read before nontrivial work: `STRUCTURE.md` (architecture, Cline SDK boundary, project-memory flow, shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md` (sandbox-escape incident behind the task-worktree contract), `docs/architecture.md`.
- `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`, `.plan/` exist **only in this fork**; upstream has `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` and its own `.plan/`.
- `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, only via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`.

## Dev commands

- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must pass before a PR. `npm run test:fast` also runs in the husky pre-commit hook.
- Task worktrees: `~/.cline/worktrees/<shortid>/kanban`, with `node_modules` and `dist` symlinked to the main checkout (`/Users/rob/dev/projects/kanban/...`) — no per-task installs.

## Session usage & cost

- SDK `usage` agent event is scoped to **one agent run**, not the session: core builds a fresh runtime per turn, so `totalCost` / `totalInputTokens` restart at zero each turn; `cost` / `inputTokens` / `outputTokens` / cache fields are per-call deltas. True session total lives only in core's `usageBySession` (persisted as `metadata.totalCost`) and is never emitted. `buildUsageSummaryPatch` (`src/cline-sdk/cline-event-adapter.ts`) accumulates deltas; context size stays per-call `inputTokens`.
- Never compute cost from a pricing table. `usage.totalCostUsd` stays `null` when provider reports none; `components/shared/task-cost-pill.tsx` hides entirely rather than showing `$0.00` (sub-cent renders `<$0.01`). Board card, detail sidebar and chat composer all render that one pill via `resolveTaskCostDisplay` (`web-ui/src/utils/task-cost.ts`) — same carried + session + auto-continue total everywhere.

## web-ui styling

- `web-ui/src/components/ui/cn.ts` is a plain `join`, **not** `tailwind-merge`: conflicting utilities resolve by stylesheet order, not class order. Never override a `Button` `size` preset with same-property classes (e.g. `px-*`); omit the class or pass no preset.
- `shared/git-status-pill.tsx` (publication chip, `git ✓` / `git ✓✓`): 11px, opaque `bg-surface-1`, muted `text-status-green/80`, no border (outline competed with cost pill), checks in one gap-free group, `relative top-[2px]` to align with the bordered cost pill.

## API surface & session plumbing

- `src/core/api-contract.ts` holds shared zod schemas + inferred types for the runtime API: `runtimeTaskSessionSummarySchema` (`reportedGitStatus`, `latestTurnCheckpoint`, `previousTurnCheckpoint`), `runtimeWorkspaceStateResponseSchema` (`repoPath`, `statePath`, `git`, `board`, `sessions`, `revision`), `runtimeWorkspaceStateSaveRequestSchema` (`expectedRevision`), `…StateConflictResponseSchema` (`currentRevision`), project task-count / project-summary schemas, `runtimeTaskWorkspaceMetadataSchema` (`taskId`, `path`, `exists`), project-memory job schemas (`runtimeProjectMemoryJobResponseSchema`, optional `skipped` with `runtimeProjectMemoryJobSkipReasonSchema`). Anything crossing runtime↔UI belongs here, not ad-hoc types.
- `StartTaskSessionRequest` lives in `src/terminal/session-manager.ts` (`startTaskSession`, `restartRequest`, clone helper; carries `cwd`, `workspacePath`, `baseRef`), consumed by `src/cline-sdk/cline-task-session-service.ts`.
- Session summaries persist via workspace state save/notify; `revision` + `expectedRevision` give optimistic concurrency (conflicts carry `currentRevision`).

## Project memory (`.kanban/`)

- `src/memory/project-memory-paths.ts`: `PROJECT_MEMORY_DIR_NAME = ".kanban"`, `PROJECT_MEMORY_CONFIG_FILENAME = "config.json"`; memories in versioned `<repo>/.kanban/memory.md`.
- Modules: `project-memory-{store,paths,settings,injection,prompt,scheduler,archive,consolidation,commit}.ts`. `project-memory-settings.ts` (`normalizeProjectMemoryOverrides`) normalizes untrusted overrides and **drops unknown/prompt keys** — new per-project settings (linked repos, aliases) must be added to that sanitizer or they're silently discarded. Credentials/prompt text never stored.
- Consolidation/compaction report why they no-op via a skip reason on the tRPC response (`consolidation_disabled`, `compaction_disabled`, `no_archived_history`, `memory_empty`, `within_size_limit`, `memory_too_small`, `empty_result`) so the UI never looks dead. Manual compaction is forced (`{ force: true }`); the `maxBytes` budget (16 KB default) only gates the automatic pass, and a forced pass still refuses empty memory or one under `MANUAL_COMPACTION_MIN_BYTES`.
- Archive feed is turn-level: `InMemoryClineMessageRepository.onTurnFinished` (adapter `agent_end`, deduped across the SDK's double `run-finished` / `done` report) → `archiveTurnCompletion`, one short entry per turn with the task-status trailer stripped.
- UI: `use-project-memory` toasts outcome (processed count, skip reason, failure) and names the running job; `ProjectMemorySection` shows spinner + "Consolidating…"/"Compacting…" and renders `response.job` (background pass running / last error).

## Worktree paths & creation

- `src/workspace/task-worktree-path.ts` owns layout constants (`KANBAN_RUNTIME_HOME_DIR_NAME = ".cline/kanban"`, `KANBAN_TASK_WORKTREES_HOME_DIR_NAME = ".cline/worktrees"`) and `buildTaskWorktreeDisplayPath(taskId, repoPath)` → `~/.cline/worktrees/<taskId>/<repoFolderLabel>`; task ids are normalized and rejected when empty or containing `/`, `\`, `..`.
- `src/workspace/task-worktree.ts` owns lifecycle: `ensureTaskWorktreeIfDoesntExist`, `deleteTaskWorktree`, `resolveTaskCwd`, `resolveTaskSessionWorktree`, `getTaskWorkspaceInfo`, `mirrorIgnoredPath` (symlinks ignored-but-needed paths), plus a setup lock (`removeTaskWorktreeSetupLock`) so an interrupted `git worktree add` recovers instead of failing "missing but already registered".
- Any "second repo per task" idea: a linked checkout would be a sibling under `~/.cline/worktrees/<taskId>/`, which path helpers and `isTaskWorktreePath` currently read as "another task's tree" — extend those helpers, don't invent a new root.

## Worktree sandbox & cross-repo requests

- Rules live in `src/prompts/task-worktree-contract.ts` (`buildTaskWorktreeContract({ worktreePath, repoPath, baseRef })`), appended to the system prompt **once at session start** by `cline-task-session-service.ts::startTaskSession` so it survives every turn. It states: work only inside `request.cwd`; only exception is a path Kanban names explicitly (e.g. project memory file); never `checkout`/`switch`/`reset`/`stash`/`clean` there; every other dir under `~/.cline/worktrees/` belongs to another task; publish with `git fetch origin` + `git push origin HEAD:refs/heads/<baseRef>`; if rejected, land the commit from a scratch checkout rather than re-pointing the worktree.
- Prompt assembly order at session start: SDK/rules prompt → `resolveHomeAgentAppendSystemPrompt` (`src/prompts/append-system-prompt.ts`) → `resolveProjectMemoryInjection({ repoPath })` → worktree contract. New system-level rules belong at one of these seams.
- Enforcement helpers: `src/workspace/path-sandbox.ts` (`isPathWithinRoot`, platform-aware) and `src/workspace/kanban-worktree-roots.ts` (`getTaskWorktreesRootPath`, `getReconcileWorktreesRootPath`, `isTaskWorktreePath`, `isKanbanWorktreePath`, `resolveOwningRepositoryPath`). The two Kanban-owned roots — `~/.cline/worktrees/<taskId>/<repo>` and `~/.cline/kanban/reconcile-worktrees/<id>` — are **never** projects; CLI commands run from them must resolve to the owning repo or they mint phantom project entries.
- Multi-repo reality: users routinely request work spanning interrelated repos, which the contract forbids. Ad-hoc workaround is `git clone <target> tmp/<name>` inside the task worktree. **Gotcha: `tmp/` is NOT in this repo's `.gitignore`** (verified via `git check-ignore -v tmp`), so such a clone shows as untracked, skews changed-file heuristics, and can be swept into a checkpoint commit. Add `tmp/` to `.gitignore` before relying on it.
- Preferred integrated path: Kanban's extra-tools channel — `cline-mcp-runtime-service.ts` (`createToolBundle()`) turns MCP servers into `SdkMcpTool[]`, passed by `cline-session-runtime.ts` as `localRuntime.extraTools` (with `disableMcpSettingsTools: true` when non-empty). A Kanban-owned tool that materialises/refreshes a named external repo inside the worktree (reusing `src/workspace/git-clone.ts`) keeps cross-repo work harness-legal. Prefer adding another *named exception* (memory file is the precedent) plus such a tool over weakening "stay inside the worktree".

## Task status protocol

- Every turn's final message ends with exactly one `GIT_STATUS: <uncommitted|committed|pushed>` and one `KANBAN_STATUS: <complete|partial|blocked>` line, written once, honestly, after the work is done. `uncommitted` unless *this* turn published; planning is not publishing. Never ask whether to continue — report `partial` and keep working.
- `src/auto-continue/task-status-marker.ts` is the single trailer scanner behind both parsers and the transcript stripper: marker must *start* its line (indent/bullet tolerated), value ends where the other marker begins, fenced code blocks ignored. A marker quoted mid-sentence or in a fence → `null`; never match `GIT_STATUS:` anywhere in the message.
- `src/auto-continue/task-status-prompt.ts` owns the prompt seam (`prependTaskStatusProtocol`, `resolveTaskSessionPrompt`) to keep the protocol module under the line budget; `renderTaskStatusProtocol` ships placeholders, never copyable sample values.
- Plan-only launch turn (`request.startInPlanMode` → `planOnlyTurnTaskIds`, cleared when a turn of its own is dispatched, kept for a steered reply) and any `mode: "plan"` session record **no** `reportedGitStatus`; stale claims clear to `null`.
- Direction of travel: a plan-only turn should come back `blocked` when it genuinely needs user approval (`blocked` = decision only the user can provide).

## Remotes, forks & PR publication

- `origin` = `https://github.com/rkconsulting/kanban.git`. Auth is a **repo-local** helper `credential.https://github.com.helper = !gh auth git-credential`, so `gh` must be on `PATH` with a valid token (`repo` + `workflow` scopes).
- SSH here authenticates as **casadomusdev** and cannot push the rkconsulting fork ("Could not read from remote repository"). Keep `origin` on HTTPS; never switch to SSH.
- `upstream` = `git@github.com:cline/kanban.git`, read-only via SSH; it deliberately does **not** use the token helper (that breaks anonymous HTTPS fetches of public repos).
- `casadomusdev` fork is retired; don't re-add it.
- `gh` is installed and authenticated as `rkconsulting`; PRs, issues, API calls go through it (older notes saying it was missing are obsolete).
- Working branch `rkc-custom`. Local `main` = old fork commit + upstream dependency-security commits merged in; it's the fork's default branch.
- PRs must head from the fork the **authenticated** account owns: `gh pr create --head casadomusdev:<branch>` fails with `must be a collaborator`; use `--head rkconsulting:<branch>`.
- Open against upstream: #688 (`perf/chat-stream`), #689 (`feat/shutdown-budget`), #690 (`feat/sidebar-cards`, dismiss *and* restore), #691 (`fix/worktree-deps`), plus cumulative overview issue #692.

## Upstream publication queue (`.pr-build/`)

- Rebuilds each publishable branch from `rkc-custom` **without checking anything out** (`merge-tree` + `commit-tree` only — a task worktree's HEAD must not move): `spine.sh` (linear rewrite on `upstream/main`), `cut.sh` (18 stacked chapters), `solo.sh` (independently mergeable branches), `series.sh` (thematic series driven by `lib.sh`), `verify.sh` (invariants), `check.sh <branch>` (typechecks a tip from a scratch extraction).
- `lib.sh` primitives: `clean_tree` (strips fork-only paths `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`, `.kanban/`, `.plan/`), `replay_one` (merge-tree cherry-pick onto a base), `resolve_theirs` (auto-resolve conflicts), `build_pr <name> <base> <msg> <commits…>`. Auto-resolutions logged to `.pr-build/conflicts.log`.
- Chapters are chronological slices of fork history because only three commits replay onto `upstream/main` on their own. Publish one chapter at a time: **GitHub cannot stack PRs across a fork** — a PR base must be a branch in the target repo.
- Chapter 18 (`interrupted-turn`) must ship in the same review round as chapter 10: it repairs a regression chapter 10 introduced, so upstream has no bug to fix until chapter 10 lands. It can't fold into chapter 10 — its hunks were written against code later chapters rewrote, and its tests assert `reportedGitStatus`, which chapter 10 lacks.
- A branch built from a fork tree silently **downgrades** dependency pins (fork `main` predates upstream's security commits: esbuild, dropped js-yaml/postcss overrides, nanoid floor). Always restore the six `package*.json` manifests from `upstream/main` unless the change genuinely adds a dependency.
- Series conflicts come from replaying commits out of chronological order: a commit whose original parent carried another group's edits to the same file conflicts (e.g. biome formatting commit `a02ee3c` vs `card-detail-view.test.tsx` touched by `9714638`). Don't drop formatting commits — upstream CI runs `biome check .` on the branch, so an unformatted intermediate tree fails.
- Global invariant after building the series: last branch's tree, minus fork-only paths, must equal `rkc-custom`'s tree; any difference means a `resolve_theirs` auto-resolution silently dropped a hunk.

## Upstream contribution rules

- Upstream is **not accepting feature PRs** — only cross-platform fixes, agent compatibility, bug fixes, and test coverage. Keep each PR small and focused; split multi-concern work.
