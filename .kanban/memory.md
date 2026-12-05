# Project Memory

## What this repo is

- Kanban (research preview, Apache-2.0, `cline/kanban`) — a local long-lived Node runtime plus a
  browser control client for running many CLI coding agents in parallel. Each task card gets its
  own git worktree + agent session; state streams to the web UI over a websocket (no polling).
- Top level: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React +
  Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context),
  `scripts/` (build/dev/dogfood).
- `src/` layout (entry point is `src/cli.ts`; there is **no** `src/cli/` directory): `commands/`
  (`task.ts`, `memory.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`,
  `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`,
  `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- Key docs to read before nontrivial work: `STRUCTURE.md` (architecture, Cline SDK boundary,
  shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`,
  `IMPLEMENT.md` (records the sandbox-escape incident that motivated the task-worktree contract).
  `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md` and `.plan/` exist **only in this fork** — upstream
  tracks `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` and its own `.plan/`.
- `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, and only via
  `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`.

## Dev commands

- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must
  pass before a PR. `npm run test:fast` also runs in the husky pre-commit hook.
- Worktrees are created under `~/.cline/worktrees/<shortid>/kanban` with `node_modules` and `dist`
  symlinked to main checkout (`/Users/rob/dev/projects/kanban/...`), so no per-task installs.

## Session usage & cost

- The Cline SDK's `usage` agent event is scoped to **one agent run**, not the session: the core
  builds a fresh agent runtime for every turn, so `totalCost` / `totalInputTokens` restart at zero
  on the next turn while `cost` / `inputTokens` / `outputTokens` / cache fields are per-call
  deltas. The real session total only exists in the core's `usageBySession` (persisted as
  `metadata.totalCost`) and is never emitted. `buildUsageSummaryPatch` in
  `src/cline-sdk/cline-event-adapter.ts` therefore accumulates the deltas; context size stays the
  per-call `inputTokens`.
- Kanban never computes cost from a pricing table. `usage.totalCostUsd` stays `null` when the
  provider reports none, and `components/shared/task-cost-pill.tsx` hides entirely rather than
  showing `$0.00` (sub-cent spend renders as `<$0.01`). Every surface that shows spend — board
  card, detail sidebar, chat composer — renders that one pill from `resolveTaskCostDisplay`
  (`web-ui/src/utils/task-cost.ts`) so they all quote the same carried + session + auto-continue
  task total.

## web-ui styling

- `web-ui/src/components/ui/cn.ts` is a plain `join`, **not** `tailwind-merge`: conflicting
  utilities resolve by stylesheet order, not class order. Never override a `Button` `size` preset
  with same-property classes (e.g. `px-*`); omit the conflicting class or pass no preset instead.

## API surface & session plumbing

- `src/core/api-contract.ts` holds the shared zod schemas + inferred types for the runtime API:
  `runtimeTaskSessionSummarySchema` (includes `reportedGitStatus`, `latestTurnCheckpoint`,
  `previousTurnCheckpoint`), `runtimeWorkspaceStateResponseSchema` (`repoPath`, `statePath`,
  `git`, `board`, `sessions`, `revision`), `runtimeWorkspaceStateSaveRequestSchema`
  (`expectedRevision`), the `…StateConflictResponseSchema` (`currentRevision`), project task-count
  / project-summary schemas, and `runtimeTaskWorkspaceMetadataSchema` (`taskId`, `path`, `exists`).
  Anything crossing the runtime↔UI boundary belongs here, not in ad-hoc types.
- `StartTaskSessionRequest` is **not** in `api-contract.ts`; the interface lives in
  `src/terminal/session-manager.ts` (`startTaskSession`, `restartRequest`, clone helper). It
  carries `cwd`, `workspacePath`, `baseRef` and is consumed by
  `src/cline-sdk/cline-task-session-service.ts`.
- Session summaries are persisted through the workspace state save/notify path; `revision` +
  `expectedRevision` give optimistic concurrency (conflict responses carry `currentRevision`).

## Worktree path & creation plumbing

- `src/workspace/task-worktree-path.ts` owns the layout constants
  (`KANBAN_RUNTIME_HOME_DIR_NAME = ".cline/kanban"`,
  `KANBAN_TASK_WORKTREES_HOME_DIR_NAME = ".cline/worktrees"`) and
  `buildTaskWorktreeDisplayPath(taskId, repoPath)` → `~/.cline/worktrees/<taskId>/<repoFolderLabel>`;
  task ids are normalized and rejected when empty or containing `/`, `\`, `..`.
- `src/workspace/task-worktree.ts` owns the lifecycle: `ensureTaskWorktreeIfDoesntExist`,
  `deleteTaskWorktree`, `resolveTaskCwd`, `resolveTaskSessionWorktree`,
  `getTaskWorkspaceInfo`, `mirrorIgnoredPath` (symlinks ignored-but-needed paths), and a
  setup-lock (`removeTaskWorktreeSetupLock`) so an interrupted `git worktree add` can recover
  instead of failing with "missing but already registered".
- Consequence for any "second repo per task" idea: a linked checkout would be a **sibling under
  `~/.cline/worktrees/<taskId>/`**, which the path helpers and `isTaskWorktreePath` currently
  interpret as "another task's tree" — extend those helpers rather than inventing a new root.

## Repo-local Kanban config (`.kanban/`)

- `src/memory/project-memory-paths.ts` defines `PROJECT_MEMORY_DIR_NAME = ".kanban"` and
  `PROJECT_MEMORY_CONFIG_FILENAME = "config.json"`; memories live in versioned
  `<repo>/.kanban/memory.md`.
- `src/memory/` modules: `project-memory-{store,paths,settings,injection,prompt,scheduler,archive,
  consolidation,commit}.ts`. `project-memory-settings.ts` normalizes untrusted overrides from
  `.kanban/config.json` (`normalizeProjectMemoryOverrides`) and **drops unknown/prompt keys** — any
  new per-project setting (e.g. linked repos) must be added to that sanitizer or it will be
  silently discarded. Credentials/prompt text are never stored there.

## Task worktree sandbox & cross-repo requests

- The rules a task agent follows live in `src/prompts/task-worktree-contract.ts`
  (`buildTaskWorktreeContract({ worktreePath, repoPath, baseRef })`). It is appended to the system
  prompt **once at session start** by `cline-task-session-service.ts::startTaskSession` so it
  survives every turn. It states: work only inside `request.cwd` (the task worktree); the only
  exception is a path Kanban names explicitly (e.g. the project memory file); never run
  `checkout`/`switch`/`reset`/`stash`/`clean` there; every other dir under `~/.cline/worktrees/`
  belongs to another task; publish with `git fetch origin` +
  `git push origin HEAD:refs/heads/<baseRef>`, and if that is rejected land the commit from a
  scratch checkout rather than re-pointing the worktree.
- Prompt assembly order at session start: SDK/rules prompt → `resolveHomeAgentAppendSystemPrompt`
  (`src/prompts/append-system-prompt.ts`) → `resolveProjectMemoryInjection({ repoPath })` →
  worktree contract. New system-level rules belong at one of these seams, not ad hoc.
- Enforcement helpers: `src/workspace/path-sandbox.ts` (`isPathWithinRoot`, platform-aware) and
  `src/workspace/kanban-worktree-roots.ts` (`getTaskWorktreesRootPath`,
  `getReconcileWorktreesRootPath`, `isTaskWorktreePath`, `isKanbanWorktreePath`,
  `resolveOwningRepositoryPath`). The two Kanban-owned roots — `~/.cline/worktrees/<taskId>/<repo>`
  and `~/.cline/kanban/reconcile-worktrees/<id>` — are **never** projects; CLI commands run from
  them must resolve to the owning repo or they mint phantom project entries.
- Multi-repo reality: the user routinely asks for work spanning several interrelated repos, which
  the contract as written forbids. The current ad-hoc workaround is `git clone <target> tmp/<name>`
  inside the task worktree. **Gotcha: `tmp/` is NOT in this repo's `.gitignore`** (verified with
  `git check-ignore -v tmp`), so such a clone appears as untracked, skews workspace-change /
  changed-file heuristics, and can be swept into a checkpoint commit. Add `tmp/` to `.gitignore`
  before relying on this.
- Better integrated path: Kanban's own extra-tools channel. `cline-mcp-runtime-service.ts`
  (`createToolBundle()`) turns configured MCP servers into `SdkMcpTool[]`, and
  `cline-session-runtime.ts` passes them as `localRuntime.extraTools` (setting
  `disableMcpSettingsTools: true` when non-empty). A Kanban-owned tool that *materialises/refreshes*
  a named external repo inside the worktree — reusing `src/workspace/git-clone.ts` — would make
  cross-repo work harness-legal and keep the sandbox rule literally true. Prefer extending the
  contract with another *named exception* (the memory file is the existing precedent) plus such a
  tool, rather than weakening "stay inside the worktree".

## Task status protocol

- Every turn's final message must end with exactly one `GIT_STATUS: <uncommitted|committed|pushed>`
  and one `KANBAN_STATUS: <complete|partial|blocked>` line, written once, honestly, only after the
  turn's work is done. `uncommitted` unless *this* turn published; planning/investigating is not
  publishing. Never reply asking whether to continue — report `partial` and keep working.
- A plan-only launch turn (`request.startInPlanMode` → `planOnlyTurnTaskIds`) must not claim it
  published anything; the event adapter tracks this and the current claim is surfaced as
  `reportedGitStatus` on the session summary (stale claims clear to `null`).

## Remotes, forks & PR publication

- `origin` = `https://github.com/rkconsulting/kanban.git`. Auth is a **repo-local** helper,
  `credential.https://github.com.helper = !gh auth git-credential`, so `gh` must be on `PATH` and
  its token must stay valid (`repo` + `workflow` scopes).
- SSH on this machine authenticates as **casadomusdev** and cannot push the rkconsulting fork
  (`git push git@github.com:rkconsulting/kanban.git` → "Could not read from remote repository").
  Keep `origin` on HTTPS; never switch it to an SSH URL.
- `upstream` = `git@github.com:cline/kanban.git`, read-only via SSH. It deliberately does **not**
  use the token helper — that helper breaks anonymous HTTPS fetches of public repos.
- The `casadomusdev` fork is retired; do not add it back as a remote.
- The `gh` CLI **is** installed and authenticated as `rkconsulting`; PRs, issues and API calls
  go through it. (Older notes claiming it was missing are obsolete.)
- Working branch: `rkc-custom`. Local `main` = the old fork commit plus upstream's dependency
  security commits merged in, and is the fork's default branch.
- Pull requests must head from the fork the **authenticated** account owns. `gh pr create --head
  casadomusdev:<branch>` fails with `must be a collaborator`; use `--head rkconsulting:<branch>`.
- Open against upstream: #688 (`perf/chat-stream`), #689 (`feat/shutdown-budget`), #690
  (`feat/sidebar-cards`, dismiss *and* restore), #691 (`fix/worktree-deps`), and the cumulative
  overview issue #692.

## Upstream publication queue

- `.pr-build/` rebuilds every publishable branch from `rkc-custom` **without checking anything
  out** (`merge-tree` + `commit-tree` only, because a task worktree's HEAD must not move):
  `spine.sh` (linear rewrite of the fork on top of `upstream/main`), `cut.sh` (18 stacked
  chapters), `solo.sh` (independently mergeable branches), `series.sh` (thematic branch series
  driven by `lib.sh`), `verify.sh` (invariants), `check.sh <branch>` (typechecks a tip from a
  scratch extraction).
- `lib.sh` primitives: `clean_tree` (strips fork-only paths `STRUCTURE.md`, `TODO.md`,
  `IMPLEMENT.md`, `.kanban/`, `.plan/`), `replay_one` (merge-tree cherry-pick onto a base),
  `resolve_theirs` (auto-resolve conflicts), `build_pr <name> <base> <msg> <commits…>`. Auto
  resolutions are logged to `.pr-build/conflicts.log`.
- Chapters are chronological slices of the fork history because only three commits replay onto
  `upstream/main` on their own. Publish one chapter at a time: **GitHub cannot stack PRs across a
  fork** — a PR base must be a branch in the target repo.
- Chapter 18 (`interrupted-turn`) must ship in the same review round as chapter 10: it repairs a
  regression the interrupt feature introduced, so upstream has no bug to fix until chapter 10
  lands. It cannot be folded into chapter 10 — its hunks were written against code that later
  chapters rewrote, and its tests assert `reportedGitStatus`, which chapter 10 does not have yet.
- A branch built from a fork tree silently **downgrades** dependency pins (the fork's `main`
  predates upstream's security commits: esbuild, dropped js-yaml/postcss overrides, nanoid floor).
  Always restore the six `package*.json` manifests from `upstream/main` unless the change
  genuinely adds a dependency.
- Series conflicts come from replaying commits out of chronological order: a group's commit whose
  original parent carried another group's edits to the same file will conflict (e.g. the biome
  formatting commit `a02ee3c` vs `card-detail-view.test.tsx` touched by `9714638`). Don't just
  drop formatting commits — upstream CI runs `biome check .` on the branch, so an unformatted
  intermediate tree fails.
- Global invariant to verify after building the series: the last branch's tree, minus fork-only
  paths, must equal `rkc-custom`'s tree. Any difference means a `resolve_theirs` auto-resolution
  silently dropped a hunk.

## Upstream contribution rules

- Upstream is **not accepting feature PRs** — only cross-platform fixes, agent compatibility,
  bug fixes, and test coverage. Keep each PR small and focused; split multi-area work.
- Feature ideas belong in a **Discussion**, but creating one in `cline/kanban` needs collaborator
  permissions (`createDiscussion` returns FORBIDDEN). `blank_issues_enabled: false` and the only
  issue template is a Bug Report, so a feature overview has to be filed as a plain issue (that is
  what #692 is, with a note explaining why).
- Upstream code rules: no `any`, no inline/dynamic imports (top-level only), production-quality
  code, tests included.
- Upstream commit style is **conventional commits** (`fix(terminal):`, `feat(agents):`, `test:`)
  with `fixes #123` / `closes #123`. This conflicts with the local fork's `[FEAT] …` / `[FIX] …`
  prefixes — reformat subjects when preparing upstream commits.
- CI on our PRs sits at `action_required` until a Cline maintainer approves the workflow run
  (first-time contributor rule), and `greptile-apps` declines to review non-allowlisted authors.
  A local `npm run typecheck` / `web:typecheck` (or `check.sh`) is the only signal available, so
  never claim CI validated something.

## History hygiene

- Kanban writes `kanban checkpoint task:<id> turn:<n>` commits into the branch alongside real
  work. They are noise for review/PRs and must be excluded or squashed out when curating history.
- Local feature commits are out of chronological order relative to each other (parallel task
  worktrees), and the fork's history contains a side branch merged back by `95e4d6c`. Linearise
  with a DAG post-order that visits a merge's parents in reverse and keeps the merge commit.

## Git identity & authorship

- Local git identity is `rkconsulting` (check `git config user.name` / `user.email` before
  rewriting history so authorship is preserved); commits intended for upstream keep that identity
  unless the user says otherwise.
