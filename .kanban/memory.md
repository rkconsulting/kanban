# Project Memory

## Repo overview

- Kanban (research preview, Apache-2.0, `cline/kanban`): local long-lived Node runtime + browser control client for running many CLI coding agents in parallel. Each task card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Top level: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React + Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context), `scripts/` (build/dev/dogfood).
- Entry point is `src/cli.ts` — there is **no** `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- Read before nontrivial work: `STRUCTURE.md` (architecture, Cline SDK boundary, shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md` (records the sandbox-escape incident behind the task-worktree contract). `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md` and `.plan/` exist **only in this fork**; upstream tracks `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` and its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated) with the active track at the top. Read it before proposing rework — the feature may already exist.
- `IMPLEMENT.md` holds the active implementation design (currently global memory, phases 0–1); when idle it reads "No active implementation task."
- `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, and only via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import the SDK — nothing there needs it.

## Dev commands

- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must pass before a PR. `npm run test:fast` runs in the husky pre-commit hook.
- Task worktrees live at `~/.cline/worktrees/<shortid>/kanban` with `node_modules` and `dist` symlinked to main checkout (`/Users/rob/dev/projects/kanban/...`), so no per-task installs.

## Session usage & cost

- SDK `usage` event is scoped to **one agent run**, not the session: core builds a fresh agent runtime each turn, so `totalCost`/`totalInputTokens` restart at zero while `cost`/`inputTokens`/`outputTokens`/cache fields are per-call deltas. True session total only exists in core's `usageBySession` (persisted as `metadata.totalCost`) and is never emitted. `buildUsageSummaryPatch` in `src/cline-sdk/cline-event-adapter.ts` accumulates the deltas; context size stays per-call `inputTokens`.
- Kanban never computes cost from a pricing table. `usage.totalCostUsd` stays `null` if the provider reports none; `components/shared/task-cost-pill.tsx` hides entirely rather than showing `$0.00` (sub-cent renders `<$0.01`). Every spend surface (board card, detail sidebar, chat composer) renders that one pill via `resolveTaskCostDisplay` (`web-ui/src/utils/task-cost.ts`) — same carried + session + auto-continue total everywhere.

## web-ui styling

- `web-ui/src/components/ui/cn.ts` is a plain `join`, **not** `tailwind-merge`: conflicting utilities resolve by stylesheet order, not class order. Never override a `Button` `size` preset with same-property classes (e.g. `px-*`); omit the conflicting class or pass no preset.

## API surface & session plumbing

- `src/core/api-contract.ts` holds shared zod schemas + inferred types: `runtimeTaskSessionSummarySchema` (includes `reportedGitStatus`, `latestTurnCheckpoint`, `previousTurnCheckpoint`), `runtimeWorkspaceStateResponseSchema` (`repoPath`, `statePath`, `git`, `board`, `sessions`, `revision`), `runtimeWorkspaceStateSaveRequestSchema` (`expectedRevision`), `…StateConflictResponseSchema` (`currentRevision`), project task-count / project-summary schemas, `runtimeTaskWorkspaceMetadataSchema` (`taskId`, `path`, `exists`). Anything crossing the runtime↔UI boundary belongs here, not ad-hoc types.
- `StartTaskSessionRequest` is **not** in `api-contract.ts`; interface lives in `src/terminal/session-manager.ts` (`startTaskSession`, `restartRequest`, clone helper). Carries `cwd`, `workspacePath`, `baseRef`; consumed by `src/cline-sdk/cline-task-session-service.ts`.
- Session summaries persist through the workspace state save/notify path; `revision` + `expectedRevision` give optimistic concurrency (conflicts carry `currentRevision`).

## Worktree path & creation plumbing

- `src/workspace/task-worktree-path.ts` owns layout constants (`KANBAN_RUNTIME_HOME_DIR_NAME = ".cline/kanban"`, `KANBAN_TASK_WORKTREES_HOME_DIR_NAME = ".cline/worktrees"`) and `buildTaskWorktreeDisplayPath(taskId, repoPath)` → `~/.cline/worktrees/<taskId>/<repoFolderLabel>`. Task ids normalized; rejected when empty or containing `/`, `\`, `..`.
- `src/workspace/task-worktree.ts` owns lifecycle: `ensureTaskWorktreeIfDoesntExist`, `deleteTaskWorktree`, `resolveTaskCwd`, `resolveTaskSessionWorktree`, `getTaskWorkspaceInfo`, `mirrorIgnoredPath` (symlinks ignored-but-needed paths), setup-lock (`removeTaskWorktreeSetupLock`) so an interrupted `git worktree add` recovers instead of failing "missing but already registered".
- "Second repo per task" consequence: a linked checkout would be a **sibling under `~/.cline/worktrees/<taskId>/`**, which path helpers and `isTaskWorktreePath` currently read as "another task's tree" — extend those helpers rather than inventing a new root.

## Repo-local project memory (`.kanban/`)

- `src/memory/project-memory-paths.ts` defines `PROJECT_MEMORY_DIR_NAME = ".kanban"`, `PROJECT_MEMORY_CONFIG_FILENAME = "config.json"`; memories live in versioned `<repo>/.kanban/memory.md`.
- `src/memory/` modules: `project-memory-{store,paths,settings,injection,prompt,scheduler,archive,consolidation,commit}.ts`. `project-memory-settings.ts` normalizes untrusted overrides (`normalizeProjectMemoryOverrides`) and **drops unknown/prompt keys** — new per-project settings must be added to that sanitizer or they are silently discarded. Credentials/prompt text never stored there.
- Job results are honest about *why nothing happened*: early exits return `skipped: runtimeProjectMemoryJobSkipReasonSchema` (`consolidation_disabled`, `compaction_disabled`, `no_archived_history`, `memory_empty`, `within_size_limit`, `memory_too_small`, `empty_result`, `not_a_git_repository`, …) on `runtimeProjectMemoryJobResponseSchema`. Manual compaction is **forced** (`{ force: true }`); the size budget only gates the automatic pass, and a forced pass still refuses an empty memory or one under `MANUAL_COMPACTION_MIN_BYTES`.
- Archive feed: `InMemoryClineMessageRepository.onTurnFinished` (adapter's `agent_end` stamp, deduped across SDK's double `run-finished`/`done`) → `archiveTurnCompletion`, one short entry per turn with the task-status trailer stripped.
- UI: `use-project-memory` toasts process count / skip reason / failure; `ProjectMemorySection` renders spinner, job name and `response.job` (background pass or last error). Never render a silent success — a no-op must look different from a dead button.

## Global memory — agreed design (active task: phases 0–1)

- Goal: the machine learns correlations between projects so a prompt naming another repo resolves accurately. Global memory is **machine-local / Kanban-operational**; project memory stays repo-local and portable.
- Two layers. **A (derived, never stored):** the existing workspace index `~/.cline/kanban/workspaces/index.json` rendered as a project table — id, folder name, path. Only those three are derivable, so nothing is guessed from code; the index is pruned when a project leaves disk, so a path can never be stale. **B (curated/learned):** `~/.cline/kanban/global-memory.md` — project shorthand table (CBM = casabot-manager, CBP = casabot-processor, …), cross-project relations, this-machine/Kanban facts. Abbreviations are learned from the user, never guessed from folder names; shorthands live in that file as a parsed table, not a second store.
- Scope of this task: **phase 0** (history archive becomes permanent: rotation at 4 MB into `<taskId>~<n>.jsonl` replaces the 256 KB truncation; consolidation stops deleting its input and uses watermarks instead) and **phase 1** (identity + injection: project table + global notes reach every session through one composed block).
- Watermark design: `{ file, entries }` per task, stored in a workspace-scoped archive-state file **outside** the archive dir so `listArchiveTaskIds` stays a plain readdir; reset when a pruned file is gone; persisted only after a successful consolidation pass. Rotation makes sealed files immutable — that is why a watermark is sound and truncation/deletion were not.
- Concurrency: several task agents write the single global file, so every write goes through `lockedFileSystem`; archive appends take a workspace-scoped lock.
- Module plan: `project-memory-paths.ts` gains `getRuntimeHomePath` + archive-state path; `project-memory-archive.ts` (rotation, listing, `readArchiveEntriesSince(watermark, budget)`, locked appends, `clearArchive` removed); new `project-memory-archive-state.ts`, `memory-text.ts` (`applyTemplate`/`boundText`/`shortenHomePath`), `global-memory-{paths,settings,store,directory,injection}.ts`, `session-memory-injection.ts`.
- Budgets/rendering: global memory default budget 8 KB, clamped 1–512 KB; the shorthand table reserves ~60 % of the block budget, notes follow; `[path missing on disk]` markers; a "this session is in …" line. Dangling/duplicate shorthands are dropped at render time.
- Injection has exactly **two** seams and both must call one composition function so no adapter gets half the memory: `cline-task-session-service.ts` (system prompt) and `agent-session-adapters.ts` (`prepareAgentLaunch` → per-adapter `combineSystemPrompts` / `withMemoryPrefix`, ~10 `projectMemoryPrompt` sites). Phase 1 renames that adapter field to `memoryPrompt`.
- Later phases (planned, not this task): agent-writable surface (`memory.global.*` tRPC + `kanban memory global alias|append`), archive management (`stats`/`list`/`prune`/`compact`/`export` + disabled-by-default `archive-policy.json`), Settings → Memory UI, a 5-minute global consolidation tick, a review-first distill into `.clinerules`, docs.
- Next track — **search**: streaming scan over archives, memory files and a derived, rebuildable SDK transcript index (`~/.cline/kanban/search-index/`). Measured basis: 5 325 SDK sessions / 5.2 GB raw but ~2 % prose and ~14 % reasoning → index text plus truncated tool heads only; no SQLite, no new dependency. Session `cwd` is `~/.cline/worktrees/<taskId>/<repo>`, so the 5-char task id in the path attributes a session to its card.
- Any global feature touching project resolution must respect the "never a project" rules (below) and key on the *owning* repo.

## Task worktree sandbox & cross-repo requests

- Rules live in `src/prompts/task-worktree-contract.ts` (`buildTaskWorktreeContract({ worktreePath, repoPath, baseRef })`), appended to the system prompt **once at session start** by `cline-task-session-service.ts::startTaskSession` so it survives every turn. States: work only inside `request.cwd` (the task worktree), except paths Kanban names explicitly (e.g. project memory file); never run `checkout`/`switch`/`reset`/`stash`/`clean` there; every other dir under `~/.cline/worktrees/` belongs to another task; publish via `git fetch origin` + `git push origin HEAD:refs/heads/<baseRef>`, and if rejected land the commit from a scratch checkout rather than re-pointing the worktree.
- Prompt assembly order at session start: SDK/rules prompt → `resolveHomeAgentAppendSystemPrompt` (`src/prompts/append-system-prompt.ts`) → memory injection → worktree contract. New system-level rules belong at one of these seams.
- Enforcement helpers: `src/workspace/path-sandbox.ts` (`isPathWithinRoot`, platform-aware) and `src/workspace/kanban-worktree-roots.ts` (`getTaskWorktreesRootPath`, `getReconcileWorktreesRootPath`, `isTaskWorktreePath`, `isKanbanWorktreePath`, `resolveOwningRepositoryPath`). The two Kanban-owned roots — `~/.cline/worktrees/<taskId>/<repo>` and `~/.cline/kanban/reconcile-worktrees/<id>` — are **never** projects; CLI commands run from them must resolve to the owning repo or they mint phantom project entries.
- Multi-repo reality: user routinely asks for work spanning interrelated repos, which the contract forbids. Ad-hoc workaround: `git clone <target> tmp/<name>` inside the task worktree. **Gotcha: `tmp/` is NOT in this repo's `.gitignore`** (verified with `git check-ignore -v tmp`), so such a clone appears untracked, skews workspace-change/changed-file heuristics, and can be swept into a checkpoint commit. Add `tmp/` to `.gitignore` before relying on it.
- Better integrated path: Kanban's extra-tools channel. `cline-mcp-runtime-service.ts` (`createToolBundle()`) turns configured MCP servers into `SdkMcpTool[]`; `cline-session-runtime.ts` passes them as `localRuntime.extraTools` (setting `disableMcpSettingsTools: true` when non-empty). A Kanban-owned tool that materialises/refreshes a named external repo inside the worktree — reusing `src/workspace/git-clone.ts` — would make cross-repo work harness-legal and keep the sandbox rule literally true. Prefer extending the contract with another *named exception* (memory file is the precedent) plus such a tool, rather than weakening "stay inside the worktree".

## Task status protocol

- Every turn's final message must end with exactly one `GIT_STATUS: <uncommitted|committed|pushed>` and one `KANBAN_STATUS: <complete|partial|blocked>` line, written once, honestly, only after the turn's work is done. `uncommitted` unless *this* turn published; planning/investigating is not publishing. Never ask whether to continue — report `partial` and keep working. Report `blocked` only when a user decision/access is genuinely required (e.g. a plan awaiting approval).
- Module split: `src/auto-continue/task-status-marker.ts` is the single trailer-line scanner behind both parsers and the transcript stripper (marker must *start* its line — indent/bullet tolerated; value ends where the other marker begins; fenced code ignored; mid-sentence or fenced quote → `null`). `src/auto-continue/task-status-prompt.ts` owns the prompt seam (`prependTaskStatusProtocol`, `resolveTaskSessionPrompt`) and ships copyable-looking placeholders, not sample values.
- Plan-only launch turn (`request.startInPlanMode` → `planOnlyTurnTaskIds`) records **no** `reportedGitStatus` (also true for a `mode: "plan"` session), so a plan turn can never claim a publication state; stale claims clear to `null`. `web-ui/src/components/shared/git-status-pill.tsx` is the surface (checkmarks in one gap-free group so `git ✓✓` reads as a single mark).

## Remotes, forks & PR publication

- `origin` = `https://github.com/rkconsulting/kanban.git`. Auth is a **repo-local** helper, `credential.https://github.com.helper = !gh auth git-credential`, so `gh` must be on `PATH` with a valid token (`repo` + `workflow` scopes).
- SSH on this machine authenticates as **casadomusdev** and cannot push the rkconsulting fork (`git push git@github.com:rkconsulting/kanban.git` → "Could not read from remote repository"). Keep `origin` on HTTPS; never switch it to SSH.
- `upstream` = `git@github.com:cline/kanban.git`, read-only via SSH. Deliberately does **not** use the token helper — that helper breaks anonymous HTTPS fetches of public repos.
- The `casadomusdev` fork is retired; do not re-add it as a remote.
- `gh` CLI **is** installed and authenticated as `rkconsulting`; PRs, issues and API calls go through it (older notes claiming it was missing are obsolete).
- Working branch: `rkc-custom`. Local `main` = old fork commit plus upstream's dependency security commits merged in; it is the fork's default branch.
- PRs must head from the fork the **authenticated** account owns. `gh pr create --head casadomusdev:<branch>` fails "must be a collaborator"; use `--head rkconsulting:<branch>`.
- Open against upstream: #688 (`perf/chat-stream`), #689

*(memo

[memory truncated]
