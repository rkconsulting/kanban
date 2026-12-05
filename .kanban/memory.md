# Kanban project memory

## Repo & architecture
- Kanban (research preview, Apache-2.0, `cline/kanban`): long-lived local Node runtime + browser control client for running many CLI coding agents in parallel. Each card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Top level: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React + Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context), `scripts/` (build/dev/dogfood).
- Entry point is `src/cli.ts` — **no** `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory.ts`, `memory-project.ts`, `memory-global.ts`, `memory-archive.ts`, `memory-shared.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- Read before nontrivial work: `STRUCTURE.md` (architecture, SDK boundary, shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md`. `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`, `.plan/` exist **only in this fork**; upstream has `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` + its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated), active track on top — read before proposing rework; the feature may already exist.
- `IMPLEMENT.md` holds the active implementation design; idle it reads "No active implementation task." Records the sandbox-escape incident behind the task-worktree contract.
- SDK boundary: `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, only via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import the SDK — LLM passes go through `runSdkOneShotCompletion` in `sdk-provider-boundary.ts` (project consolidation, archive-digest, global consolidation, distill).
- `src/core/api-contract.ts` holds shared zod schemas + inferred types (`runtimeTaskSessionSummarySchema`, global-memory schemas, job skip reasons); runtime and web-ui share those types rather than re-declaring shapes.

## Memory layers
- **Global memory** (machine-wide, `~/.cline/kanban/global-memory.md`): thinnest layer — project shorthand table + cross-project relations + this-machine conventions. Not a wiki; the only layer that can never be committed anywhere.
- **Project memory** (`<repo>/.kanban/memory.md`, committed): per-repo distilled knowledge.
- **`.clinerules`**: produced only by an explicit, review-first distill action.
- Single injection seam: `resolveSessionMemoryInjection(repoPath)` composes global then project memory into one system-prompt block, with a prompt-prefix fallback; used by task sessions and home-sidebar sessions. It reads the **main repo root**, not the task worktree, so worktrees always see current memory.
- Invariants: never project-specific detail in global memory; never machine paths copied into project memory or `.clinerules`; never secrets/tokens/raw transcripts.

## Dev commands
- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must pass before a PR. `npm run test:fast` runs in the husky pre-commit hook (~899 tests, seconds — use as broad signal, not just targeted dirs).
- Targeted: `npx vitest run test/runtime/memory` (memory suite), `npx vitest run test/runtime/terminal test/runtime/cline-sdk` (session/adapter seams), `npx tsc -p tsconfig.json --noEmit`.
- Lint/format is **Biome** (`npx @biomejs/biome check .`); `check --write .` applies safe fixes only and is the normal way to clear formatting drift before re-checking.
- Task worktrees live at `~/.cline/worktrees/<shortid>/kanban`, with `node_modules` and `dist` symlinked to the main checkout (`/Users/rob/dev/projects/kanban/...`), so no per-task installs. Run commands from the worktree path the task gives you, not the main checkout.
- One-off renderer checks: throwaway `tsx` script under `/tmp` (e.g. `npx tsx /tmp/smoke-global-memory.mts`), not committed scratch tests.
- CLI smoke tests: point `HOME` at a temp dir with a hand-written `~/.cline/kanban/workspaces/index.json` (`{version, entries, repoPathToId}`) plus fake project dirs, then `HOME=/tmp/... npx tsx src/cli.ts memory alias …`. Exercises the real index/render path without touching the user's machine. Same harness works for `memory archive stats|list|export|prune|compact|housekeeping` and `memory archive --help`.

## Session usage & cost
- SDK `usage` event is scoped to **one agent run**, not the session: core builds a fresh agent runtime each turn, so `totalCost`/`totalInputTokens` restart at zero while `cost`/`inputTokens`/`outputTokens`/cache fields are per-call deltas. True session total exists only in core's `usageBySession` (persisted as `metadata.totalCost`) and is never emitted. `buildUsageSummaryPatch` (`src/cline-sdk/cline-event-adapter.ts`) accumulates the deltas; context size stays per-call `inputTokens`.
- Kanban never computes cost from a pricing table. `usage.totalCostUsd` stays `null` if the provider reports none; `components/shared/task-cost-pill.tsx` hides entirely rather than showing `$0.00` (sub-cent renders `<$0.01`). Every spend surface (board card, detail sidebar, chat composer) renders that one pill via `resolveTaskCostDisplay` (`web-ui/src/utils/task-cost.ts`) — same carried + session + auto-continue total everywhere.

## web-ui styling
- `web-ui/src/components/ui/cn.ts` is a plain `join`, **not** `tailwind-merge`: conflicting utilities resolve by stylesheet order, not class order. Never override a `Button` `size` preset with same-property classes (e.g. `px-*`); omit the conflicting class or pass no preset.

## Status protocol
- One trailer scanner (`task-status-marker`): `KANBAN_STATUS:` (complete/partial/blocked) drives auto-continue; `GIT_STATUS:` (uncommitted/committed/pushed) drives the card badge. Strippers remove only what Kanban itself injected, so the transcript shows exactly what the user typed.

## Project memory (`.kanban/`)
- Per-project memory lives **inside the repo** at `<repoRoot>/.kanban/`; only distilled `memory.md` is committed, raw history never is.
- Two archive feeds, both required: `onTurnFinished` (one short entry per finished turn, `hookEventName: "agent_end"`, deduped against the SDK's double `run-finished`/`done` report, status trailer stripped — what normal tasks actually produce) and `onDiscard` (bulk feed, only past 400 retained messages). Without the turn feed the archive stays empty and every consolidation is a silent no-op.
- Raw archive (`~/.cline/kanban/workspaces/<id>/archive/*.jsonl`) is **append-only and permanent by default**: a consolidation pass never deletes or rewrites what it read; it advances a watermark (`archive-state.json`, `{ file, entries }` per task). Rotation seals the active file at 4 MB into `<taskId>~<n>.jsonl`; truncation would shift entry indices and break the watermark.
- A watermark pointing at a file that no longer exists (explicit prune) resets to the oldest surviving file. Duplicate merges make one redundant model call the worst case, never a lost fact.
- Automatic memory is **committed, not just written**: `project-memory-commit` runs once per automatic pass and commits only `<repo>/.kanban/memory.md` (`git commit -- <path>`), so user staged/unstaged work is untouched. Skips on mid-git-operation (`MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `rebase-*`), when git ignores `.kanban/`, and when the file is unchanged; `--no-verify` keeps project hooks out of background passes. Hand-edited memory (dialog, `kanban memory …`) stays a normal working-tree change.
- Automatic compaction gated by `maxBytes`; manual ("Compact now" → `compactProjectMemory(…, { force: true })`) is not gated but still refuses `memory_empty` and anything below `MANUAL_COMPACTION_MIN_BYTES` (`memory_too_small`).
- A pass that does no work **reports why** via `ProjectMemoryJobResult.skipped` (`consolidation_disabled` / `compaction_disabled` / `no_archived_history` / `memory_empty` / `within_size_limit` / `memory_too_small` / `empty_result`); `utils/project-memory-job.ts` renders the dialog message. `useProjectMemory` toasts successes (with processed count) and names the running job.
- Settings split by scope: global prompts in `~/.cline/kanban/memory-defaults.json` (Settings → Memory); project overrides in `.kanban/config.json` (toggles, size budget only — a project can never pin a prompt).
- Consolidation scheduler is unref'd and best-effort; never blocks task startup.
- `kanban memory show --project-path <path>` reads another project's memory from a session; project-memory content is never copied into a worktree.

## Global memory (machine-wide)
- Paths in `src/memory/global-memory-paths.ts`: `getGlobalMemoryPath()` (`global-memory.md`), `getGlobalMemoryConfigPath()` (`global-memory.json` = user toggles/budget), `getGlobalMemoryStatePath()` (`global-memory-state.json` = machine-generated pass bookkeeping, deliberately separate from user-edited config).
- Budget/limits in `global-memory-settings.ts`: default 8 KB, min 1024, max 512 KB; `PROJECT_TABLE_BUDGET_RATIO = 0.6` (project table may claim 60% before notes are cut, so hundreds of projects can't squeeze out the notes).
- `GlobalMemorySettings = { enabled, maxBytes, consolidationEnabled, compactionEnabled }`; `normalizeGlobalMemoryOverrides` sanitizes untrusted JSON and `mergeOverrides` iterates keys generically so new fields aren't silently dropped. `getGlobalMemorySize()` → `{ bytes, approxTokens, updatedAt }`.
- `src/memory/global-memory-consolidation.ts`: `consolidateGlobalMemory` / `compactGlobalMemory` with a documented skip-reason set (`no_project_memory`, `unchanged_inputs`, `shorthand_table_lost`, plus shared `*_disabled` / `memory_empty` / `within_size_limit` / `memory_too_small` / `empty_result`). Fresh-input gate compares each indexed project's `.kanban/memory.md` mtime+bytes against the state watermark; a successful pass advances the watermark only for projects it consumed and caps inputs per pass.
- **Shorthand-table-loss guard**: if the previous global memory had N shorthand rows and the model returns fewer, the write is refused (`shorthand_table_lost`) and old content kept. Dropping a shorthand must be a deliberate user edit, never an LLM side effect.
- The global pass reads **project memories, not raw archives** — already distilled; the project pass owns the archive on its own schedule.
- Prompts in `src/memory/global-memory-prompt.ts`: `DEFAULT_GLOBAL_MEMORY_CREATION_PROMPT`, `DEFAULT_GLOBAL_MEMORY_COMPACTION_PROMPT`, `renderGlobalMemoryCreationPrompt` (tokens `{{existing_memory}}` / `{{projects}}`), `renderGlobalMemoryCompactionPrompt`, `GlobalMemoryProjectMemory = { name, path, memory }`. Overridden from `memory-defaults.json` (`globalCreationPrompt` / `globalCompactionPrompt`), surfaced through existing `memory.getPrompts` / `savePrompts` tRPC and the existing prompts section in Settings → Memory — not a second prompt editor.
- Distill → `.clinerules` is a **manual, review-first one-shot**: over global + project memory via `runSdkOneShotCompletion`, returns proposed rules text; UI shows it in a textarea with copy and an explicit "append to `.clinerules`" confirm. No task context required, never automatic.

## Raw archive management (local, opt-in)
- Modules in `src/memory/`:
  - `project-memory-archive.ts` (`listArchiveTaskIds`, `appendArchiveEntries`)
  - `project-memory-archive-files.ts` (`listArchiveFileNames`, `parseArchiveFileName` — exposes `sealIndex`, `0`/absent for the active file)
  - `project-memory-archive-manage.ts` (`describeArchiveFile`, `describeArchiveTask`, `describeArchiveWorkspace`, `planArchivePrune`, `executeArchivePrune` → `{ deletedEntries, deletedBytes, resetWatermarks }`, `exportArchiveTask`)
  - `project-memory-archive-digest.ts` (`planArchiveDigest`, `executeArchiveDigest`, `ArchiveDigestDeps = { resolveLaunchConfig }`)
  - `project-memory-archive-policy.ts`, `project-memory-archive-housekeeping.ts`, `project-memory-archive-state.ts` (`removeArchiveWatermarks`)
- `project-memory-paths.ts` owns every archive path helper, including `getArchivePolicyPath()` = `~/.cline/kanban/archive-policy.json` (machine-local, never committed — how much history *this* install keeps).
- Policy (`ArchiveHousekeepingPolicy`): `{ enabled, runIntervalHours, compactOlderThanDays, pruneOlderThanDays }`, defaults `false / 24 / 180 / 365`. Ships **disabled** on purpose — keeping less history is always an explicit choice. `normalizeArchivePolicy` clamps untrusted JSON (hours 1–720, days 0–3650, 0 disables a dimension); `saveArchivePolicy` merges partials, `mkdir -p`s, writes `{ version: 1, ...policy }` via `lockedFileSystem.writeJsonFileAtomic(…, { lock: null })`.
- Core invariants (in `STRUCTURE.md` → "Archive management"; keep in sync with `AGENTS.md`):
  - Prune deletes **whole sealed files**, never rewrites one; a rewritten file invalidates a consumer's `{ file, entries }` watermark, so files straddling the cutoff are kept whole and reported as `straddling` (from `describeArchiveFile`). The active file is never a candidate.
  - A digest **takes the lowest seal index of the range it replaces**, preserving read order (index ascending, active last). Only a *contiguous* run starting at the oldest sealed file may be digested — stopping at the first non-qualifying file keeps the digest sorted correctly.
  - A digest inherits the range's **newest** timestamp, so an age-based prune retires the summarised window on the same schedule as the entries it replaced (deliberate, documented, tested layering).
  - Deleting or replacing files drops the task's watermark (`removeArchiveWatermarks`) so the next consolidation re-reads from the oldest surviving file and the merge prompt dedupes.
- `runArchiveHousekeeping(deps, { workspaceIds, policy?, apply, now? })` → `{ dryRun, ranAt, policy, workspaces[] }`; **compaction runs before pruning** so a range about to be deleted becomes a findable digest first, and task ids are re-listed after a digest pass because it replaced files. Per-workspace report: `compactedFiles/Entries`, `prunedFiles/Entries/Bytes`, `resetWatermarks`, `errors`. Size-budget overflow pruning (`maxBytesPerWorkspace`) deliberately dropped from this phase.
- No scheduler wiring yet: nothing calls `runArchiveHousekeeping` on a timer, so today it is a CLI action and a dry run unless `--apply`/`--yes`. Also deferred: exposing the digest prompt in Settings.
- CLI `kanban memory archive stats|list|export|prune|compact|housekeeping` (`src/commands/memory-archive.ts`, registered from `commands/memory.ts`). Shared `--project-path <path>` / `--task <id>`; all resolve the workspace via `resolveRepo(projectPath, cwd)` and emit JSON via `runMemoryCommand` from `./memory-shared`.
- Destructive subcommands **plan first**: `prune` / `compact` accept `--older-than <days>` (defaults 365 / 180) and print the plan unless `--yes`; `housekeeping` takes `--enable` / `--disable` / `--yes`.

## Settings → Memory UI (web-ui)
- Runtime query helpers + hooks follow the existing pattern: `web-ui/src/runtime/global-memory-query.ts` + `hooks/use-global-memory.ts`, and `web-ui/src/runtime/archive-query.ts` + its hook.
- Archive management exposed over workspace-scoped tRPC: `memory.archive.{stats, getPolicy, savePolicy, prune, compact}` — prune/compact return the plan first and only apply on explicit confirm, mirroring CLI `--yes`.
- Sections: `components/shared/global-memory-section.tsx` (content editor, budget/readout, consolidation toggles, shorthand table, consolidate/compact actions, distill-to-`.clinerules` review box) and `components/shared/archive-section.tsx` (stats + dry-run prune/compact). Both mount in the Settings → Memory page (source memory truncated at this point).
