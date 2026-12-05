## Repo overview

- Kanban (research preview, Apache-2.0, `cline/kanban`): local long-lived Node runtime + browser control client for running many CLI coding agents in parallel. Each task card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Top level: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React + Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context), `scripts/` (build/dev/dogfood).
- Entry point is `src/cli.ts` — there is **no** `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- Read before nontrivial work: `STRUCTURE.md` (architecture, Cline SDK boundary, shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md` (records the sandbox-escape incident behind the task-worktree contract). `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md` and `.plan/` exist **only in this fork**; upstream tracks `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` and its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated) with the active track at the top. Read it before proposing rework — the feature may already exist.
- `IMPLEMENT.md` holds the active implementation design; when idle it reads "No active implementation task."
- `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, and only via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import the SDK — LLM passes go through `sdk-provider-boundary.ts`.

## Dev commands

- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must pass before a PR. `npm run test:fast` runs in the husky pre-commit hook.
- Targeted verification: `npx vitest run test/runtime/memory` (memory suite), `npx vitest run test/runtime/terminal test/runtime/cline-sdk` (session/adapter seams), `npx tsc -p tsconfig.json --noEmit`.
- Lint/format is **Biome** (`npx @biomejs/biome check .`); `check --write .` applies safe fixes only and is the normal way to clear formatting drift before re-checking.
- Task worktrees live at `~/.cline/worktrees/<shortid>/kanban` with `node_modules` and `dist` symlinked to main checkout (`/Users/rob/dev/projects/kanban/...`), so no per-task installs. Run commands from the worktree path the task gives you, not the main checkout.
- Full `test:fast` suite is ~867 tests / 82 files and runs in a few seconds; use it as the broad signal, not just the targeted dirs.
- For one-off renderer checks, write a throwaway `tsx` script under `/tmp` (e.g. `npx tsx /tmp/smoke-global-memory.mts`) rather than committing scratch tests.

## Session usage & cost

- SDK `usage` event is scoped to **one agent run**, not the session: core builds a fresh agent runtime each turn, so `totalCost`/`totalInputTokens` restart at zero while `cost`/`inputTokens`/`outputTokens`/cache fields are per-call deltas. True session total only exists in core's `usageBySession` (persisted as `metadata.totalCost`) and is never emitted. `buildUsageSummaryPatch` in `src/cline-sdk/cline-event-adapter.ts` accumulates the deltas; context size stays per-call `inputTokens`.
- Kanban never computes cost from a pricing table. `usage.totalCostUsd` stays `null` if the provider reports none; `components/shared/task-cost-pill.tsx` hides entirely rather than showing `$0.00` (sub-cent renders `<$0.01`). Every spend surface (board card, detail sidebar, chat composer) renders that one pill via `resolveTaskCostDisplay` (`web-ui/src/utils/task-cost.ts`) — same carried + session + auto-continue total everywhere.

## web-ui styling

- `web-ui/src/components/ui/cn.ts` is a plain `join`, **not** `tailwind-merge`: conflicting utilities resolve by stylesheet order, not class order. Never override a `Button` `size` preset with same-property classes (e.g. `px-*`); omit the conflicting class or pass no preset.

## API surface & session plumbing

- `src/core/api-contract.ts` holds shared zod schemas + inferred types (`runtimeTaskSessionSummarySchema`, etc.); keep runtime and web-ui on those types rather than re-declaring shapes. New global-memory schemas live there too (see below).
- Session memory injection has a single seam: `resolveSessionMemoryInjection(repoPath)` composes **global** memory (machine-wide) then **project** memory (`<repo>/.kanban/memory.md`) into one system-prompt block, with a prompt-prefix fallback. Task sessions and home-sidebar sessions both go through it.
- The status protocol is one trailer scanner (`task-status-marker`): `KANBAN_STATUS:` (complete/partial/blocked) drives auto-continue, `GIT_STATUS:` (uncommitted/committed/pushed) drives the card badge. Strippers remove only what Kanban itself injected, so the transcript shows exactly what the user typed.

## Project memory (`.kanban/`)

- Per-project memory lives **inside the repo** at `<repoRoot>/.kanban/`; only distilled `memory.md` is committed, raw history never is.
- Two archive feeds are both required: `onTurnFinished` (one short entry per finished turn, `hookEventName: "agent_end"`, deduped against the SDK's double `run-finished`/`done` report, status trailer stripped — this is what normal tasks actually produce) and `onDiscard` (bulk feed, only past 400 retained messages). Without the turn feed the archive stays empty and every consolidation is a silent no-op.
- The raw archive (`~/.cline/kanban/workspaces/<id>/archive/*.jsonl`) is **append-only and permanent**: a consolidation pass never deletes or rewrites what it read, it advances a watermark (`archive-state.json`, `{ file, entries }` per task) instead. Rotation seals the active file at 4 MB into `<taskId>~<n>.jsonl`; truncation would shift entry indices and break the watermark.
- A watermark pointing at a file that no longer exists (explicit prune) resets to the oldest surviving file. Duplicate merges make one redundant model call the worst case, never a lost fact — `memory.md` already holds the distillation.
- Automatic memory is **committed, not just written**: `project-memory-commit` runs once per automatic pass and commits only `<repo>/.kanban/memory.md` (`git commit -- <path>`), so user staged/unstaged work is untouched. Skips on mid-git-operation (`MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `rebase-*`), when git ignores `.kanban/`, and when the file is unchanged; `--no-verify` keeps project hooks out of background passes. Hand-edited memory (dialog, `kanban memory …`) stays a normal working-tree change.
- Automatic compaction is gated by `maxBytes`; manual ("Compact now" → `compactProjectMemory(…, { force: true })`) is not, but still refuses `memory_empty` and anything below `MANUAL_COMPACTION_MIN_BYTES` (`memory_too_small`).
- A pass that does no work **reports why** via `ProjectMemoryJobResult.skipped` (`consolidation_disabled` / `compaction_disabled` / `no_archived_history` / `memory_empty` / `within_size_limit` / `memory_too_small` / `empty_result`); `utils/project-memory-job.ts` renders the dialog message. `useProjectMemory` toasts successes (with processed count) and names the running job.
- Settings split by scope: global prompts in `~/.cline/kanban/memory-defaults.json` (Settings → Memory), project overrides in `.kanban/config.json` (toggles, size budget only — a project can never pin a prompt).
- The consolidation scheduler is unref'd and best-effort; it never blocks task startup.
- Injection reads the **main repo root**, not the task worktree, so worktrees always see current memory.
- `kanban memory show --project-path <path>` reads another project's memory from a session; project-memory content is never copied into a worktree.

## Global memory (machine-wide)

- `~/.cline/kanban/global-memory.md` is **never committed** — it describes this machine/Kanban install, so it has no repo to belong to. It carries project shorthands, cross-project relations, and machine/Kanban facts.
- **Identity is derived, knowledge is curated.** Project id, folder name and path are read live from `~/.cline/kanban/workspaces/index.json` on every render (stored paths can't go stale); only the `## Project shorthands` table and the prose notes live in the file. Shorthands can't be derived from a folder name, so they are learned from the user, never guessed.
- **Task worktrees are excluded from the project table.** `index.json` registers `~/.cline/worktrees/<id>/kanban` entries for every running task; the renderer drops them (`isTaskWorktreePath`) so the block lists only real projects (verified: 20 rows, ~1.7 KB of an 8 KB budget).
- A shorthand is used only when the live index confirms it: a row naming an unregistered project is dropped, and a shorthand claimed by two projects is dropped from both. Ambiguity must fail closed or the agent is pointed at the wrong repository.
- The rendered block is bounded by `maxBytes` (default 8 KB, tuned in `global-memory.json`). The project table is measured first and may take at most `PROJECT_TABLE_BUDGET_RATIO` (60%); notes get the remainder (`NOTES_SECTION_OVERHEAD_BYTES` reserved) and are truncated, so a machine with hundreds of projects can't squeeze them out.
- A registered project whose directory is missing renders `[missing]`, not dropped — an unmounted volume must not read as "no such project"; the agent is told to verify the path. Existence probing is skipped above `MAX_PROBED_PROJECTS` (200) to bound syscalls.
- Rendered shape: `## Project shorthands` table (Short / Project / Path, paths relative to `~/dev/projects/` unless absolute), a `This session is in: <project> (<path>)` line, then guidance pointing agents at `kanban memory show --project-path <path>` and warning them never to `cd` out of their worktree.
- Order in the injected block: global (broader) first, then project (more specific). It lands in the system prompt at session start, so transcript strippers never see it and it never becomes a chat message, card title, or git artifact.
- Written by several concurrent task agents, so every write is atomic + locked (`lockedFileSystem`); the block is read fresh at each session start.
- `src/memory/global-memory-injection.ts` exposes two entry points: `resolveGlobalMemoryInjection` (thin wrapper returning `string | null`, used by prompt composition) and `resolveGlobalMemoryInjectionWithOverview` (returns `GlobalMemoryInjectionResult = { block, overview }`, `overview: GlobalMemoryOverview = { rows, shorthands, injectedBytes }`). Support modules: `global-memory-directory.ts` (`buildProjectRows`, `renderProjectTable`, `findProjectRow`, `parseShorthandTable`, `stripShorthandSection`, row/shorthand types), `global-memory-settings.ts`, `global-memory-store.ts`, `memory-text.ts` (`boundText`, `byteLength`).
- `WithOverview` loads settings/content/index in one `Promise.all`, then computes rows + shorthands **before** the `enabled` check so a disabled install can still list its projects; `injectedBytes` is `0` whenever nothing is injected. Content/settings/size for the editor come from the store, not the overview (avoids double reads). Errors return `block: null` + a shared `EMPTY_OVERVIEW` — memory is best-effort and never blocks session launch.
- Memory API/UI wiring (current work): contract schemas in `src/core/api-contract.ts` — `runtimeGlobalProjectEntrySchema` (`workspaceId`, `name`, `path`, `displayPath`, `shorthands[]`, `missing`), `runtimeGlobalMemorySettingsSchema`, `runtimeGlobalMemorySizeSchema`, `runtimeGlobalMemoryResponseSchema` (`path`, `exists`, `content`, `size`, `settings`, `projects[]`, `injectedBytes`), plus save requests: content, settings patch (`enabled?`, `maxBytes?`), shorthand upsert (`project`, `shorthand`), shorthand remove (`shorthand`). Contracts are machine-wide, so they carry no `isCurrent` (rows have it; the mapping drops it).
- Handlers (`memory-api` + `memory.global.*` tRPC procedures) return the full rebuilt `RuntimeGlobalMemoryResponse` after every mutation so the UI never needs a refetch. Shorthand set/remove resolve the project reference by name, id, path **or** existing shorthand and, on failure, throw an LLM-friendly error naming the known projects.

## Conventions & gotchas

- Tests that touch HOME must set it to a temp dir; other suites (e.g. `cline-task-session-service`) may hit the real `~/.cline/kanban/workspaces/index.json` and render a real project table into prompts — harmless but does real fs stats, and assertions must not depend on the user's machine state.
- `AGENTS.md` says **never commit unless the user asks**; that overrides the generic "commit when a task finishes" habit. In Kanban task worktrees, leave work uncommitted and report `GIT_STATUS: uncommitted` unless this turn actually published.
- Work within the task worktree; the only writes outside it that Kanban sanctions are the two memory paths it names (project `.kanban/memory.md`, global memory via the UI/CLI). Task agents must **not** write `global-memory.md` from inside a worktree — give the user a snippet to paste (or use the memory API) instead.
- Repo rule: every new file must be recorded in `STRUCTURE.md`. Completion protocol: update `STRUCTURE.md`/`TODO.md` (tick shipped phases, record root cause + tests/docs), then clear `IMPLEMENT.md`.
- Formatter/lint failures on new files are expected after a large edit batch — run `biome check --write .` then re-run typecheck + targeted tests, not the whole suite first.
- Large `editor` replacements fail silently on whitespace/formatting drift ("text not found"). Biome reformats regions (e.g. collapsing a multi-line `Promise.all` into one line), so after a failed edit **re-read the exact current lines** and replace a smaller, verbatim chunk instead of resending the whole block.
