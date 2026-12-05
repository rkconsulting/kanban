# Kanban project memory

## Working with this user
- Default to **plan first** on feature work: inspect the codebase, present a concrete implementation plan, and stop for explicit approval before any write tool or file edit. The user states this explicitly and will say when to implement.
- Expects design input beyond the literal ask (they often ask "any ideas?"): sketch the candidate set of what *else* belongs in a feature, then converge on the plan — don't implement extras unasked.
- Prefers reading real seams (registries, prompt-injection paths, existing state files) over guessing; a plan should name exact files and the invariants it must not break.

## Repo & architecture
- Kanban (research preview, Apache-2.0, `cline/kanban`): long-lived local Node runtime + browser control client for running many CLI coding agents in parallel. Each card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Top level: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React + Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context), `scripts/` (build/dev/dogfood). `docs/` holds only `architecture.md` + `README.md`.
- Entry point is `src/cli.ts` — **no** `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory.ts`, `memory-project.ts`, `memory-global.ts`, `memory-archive.ts`, `memory-shared.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- `src/memory/` contains **only** `project-memory-*` modules (`paths`, `store`, `prompt`, `injection`, `archive`, `consolidation`, `scheduler`, `settings`, `commit`); global-memory command/store code lives elsewhere (e.g. `src/commands/memory-global.ts`).
- Read before nontrivial work: `STRUCTURE.md` (architecture, SDK boundary, shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md`. `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`, `.plan/` exist **only in this fork**; upstream has `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` + its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated), active track on top ("Current track: none." when idle) — read before proposing rework; the feature may already exist.
- `IMPLEMENT.md` holds the active implementation design; idle it reads "No active implementation task." Records the sandbox-escape incident behind the task-worktree contract.
- SDK boundary: `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, only via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import the SDK — LLM passes go through `runSdkOneShotCompletion` in `sdk-provider-boundary.ts` (project consolidation, archive-digest, global consolidation, distill).
- `src/core/api-contract.ts` holds shared zod schemas + inferred types (`runtimeTaskSessionSummarySchema`, global-memory + archive schemas, job skip reasons); runtime and web-ui share those types rather than re-declaring shapes.

## Memory layers
- **Global memory** (machine-wide, `~/.cline/kanban/global-memory.md`): thinnest layer — project shorthand table + cross-project relations + this-machine conventions. Not a wiki; the only layer that can never be committed anywhere.
- **Project memory** (`<repo>/.kanban/memory.md`, committed): per-repo distilled knowledge.
- **`.clinerules`**: produced only by an explicit, review-first distill action.
- Single injection seam: `resolveSessionMemoryInjection(repoPath)` composes global then project memory into one system-prompt block, with a prompt-prefix fallback; used by task sessions and home-sidebar sessions. It reads the **main repo root**, not the task worktree, so worktrees always see current memory.
- Invariants: never project-specific detail in global memory; never machine paths copied into project memory or `.clinerules`; never secrets/tokens/raw transcripts.

## Global memory — requested direction (in progress)
- Goal: a model reading a user message that merely *mentions* another project must instantly resolve it from global memory — no clarifying question.
- Must-learn facts, in priority order: (1) **where each project lives on disk**, (2) **project abbreviations/aliases** (CBM = casabot-manager, CBP = casabot-processor, meetbot), (3) **cross-project relations** — e.g. casabot-manager usually goes with casabot-processor; MCP servers are normally fronted by `mcpo`; meetbot's frontend lives in casabot-manager.
- These are meant to be **learned automatically** from activity, not hand-maintained; the existing layer already has the right shape (shorthand table + relations + machine conventions), the gap is population/derivation and lookup reliability.
- Candidate additional facts to consider: shared vocabulary/domain terms, repo-ownership of shared libs, local services & ports, package manager / toolchain conventions, standing personal "always/never" preferences, and which project a task's work usually cascades into.

## Project memory (`.kanban/`)
- Per-project memory lives **inside the repo** at `<repoRoot>/.kanban/`; only distilled `memory.md` is committed, raw history never is.
- Two archive feeds, both required: `onTurnFinished` (one short entry per finished turn, `hookEventName: "agent_end"`, deduped against the SDK's double `run-finished`/`done` report, status trailer stripped — what normal tasks actually produce) and `onDiscard` (bulk feed, only past 400 retained messages). Without the turn feed the archive stays empty and every consolidation is a silent no-op.
- Raw archive (`~/.cline/kanban/workspaces/<id>/archive/*.jsonl`) is **append-only and permanent by default**: a consolidation pass never deletes or rewrites what it read; it advances a watermark (`archive-state.json`, `{ file, entries }` per task). Rotation seals the active file at 4 MB into `<taskId>~<n>.jsonl`; truncation would shift entry indices and break the watermark.
- A watermark pointing at a file that no longer exists (explicit prune) resets to the oldest surviving file. Duplicate merges make one redundant model call the worst case, never a lost fact.
- Automatic memory is **committed, not just written**: `project-memory-commit` runs once per automatic pass and commits only `<repo>/.kanban/memory.md` (`git commit -- <path>`), so user staged/unstaged work is untouched. Skips on mid-git-operation (`MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `rebase-*`), when git ignores `.kanban/`, and when the file is unchanged; `--no-verify` keeps project hooks out of background passes. Hand-edited memory (dialog, `kanban memory …`) stays a normal working-tree change.
- Automatic compaction gated by `maxBytes`; manual ("Compact now" → `compactProjectMemory(…, { force: true })`) is not gated but still refuses `memory_empty` and anything below `MANUAL_COMPACTION_MIN_BYTES` (`memory_too_small`).
- A pass that does no work **reports why** via `ProjectMemoryJobResult.skipped` (`consolidation_disabled` / `compaction_disabled` / `no_archived_history` / `memory_empty` / `within_size_limit` / `memory_too_small` / `empty_result`); the UI must surface the reason or a click looks like a dead button.

## Dev commands
- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must pass before a PR. `npm run test:fast` runs in the husky pre-commit hook (~899 tests, seconds — use as broad signal, not just targeted dirs).
- Targeted: `npx vitest run test/runtime/memory` (memory suite), `npx vitest run test/runtime/terminal test/runtime/cline-sdk` (session/adapter seams), `npx tsc -p tsconfig.json --noEmit`.
- Lint/format is **Biome** (`npx @biomejs/biome check .`); `check --write .` applies safe fixes only and is the normal way to clear formatting drift before re-checking.
- Task worktrees live at `~/.cline/worktrees/<shortid>/kanban` (5-char shortid), with `node_modules` and `dist` symlinked to the main checkout (`/Users/rob/dev/projects/kanban/...`), so no per-task installs. Run commands from the worktree path the task gives you, not the main checkout.
- One-off renderer checks: throwaway `tsx` script under `/tmp` (e.g. `npx tsx /tmp/smoke-global-memory.mts`), not committed scratch tests.
- CLI smoke tests: point `HOME` at a temp dir with a hand-written `~/.cline/kanban/workspaces/index.json` (`{version, entries, repoPathToId}`) plus fake project dirs, then `HOME=/tmp/... npx tsx src/cli.ts memory alias …`. Exercises the real index/render path without touching the user's machine. Same harness works for `memory archive stats|list|export|prune|compact|housekeeping` and `memory archive --help`.

## Session usage & cost
- SDK `usage` event is scoped to **one agent run**, not the session: core builds a fresh agent runtime each turn, so `totalCost`/`totalInputTokens` restart at zero while `cost`/`inputTokens`/`outputTokens`/cache fields are per-call deltas. True session total exists only in core's `usageBySession` (persisted as `metadata.totalCost`) and is never emitted. `buildUsageSummaryPatch` (`src/cline-sdk/cline-event-adapter.ts`) accumulates the deltas; context size stays per-call `inputTokens`.
- Kanban never computes cost from a pricing table. `usage.totalCostUsd` stays `null` if the provider reports none; `components/shared/task-cost-pill.tsx` hides entirely rather than showing `$0.00` (sub-cent renders `<$0.01`). Every spend surface (board card, detail sidebar, chat composer) renders that one pill via `resolveTaskCostDisplay` (`web-ui/src/utils/task-cost.ts`) — same carried + session + auto-continue total everywhere.

## web-ui styling
- `web-ui/src/components/ui/cn.ts` is a plain `join`, **not** `tailwind-merge`: conflicting utilities resolve by stylesheet order, not class order. Never override a `Button` `size` preset with same-property classes (e.g. `px-*`); omit the conflicting class or pass no preset.

## Status protocol
- One trailer scanner (`src/auto-continue/task-status-marker.ts`): `KANBAN_STATUS:` (complete/partial/blocked) drives auto-continue; `GIT_STATUS:` (uncommitted/committed/pushed) drives the card badge.
- Parsing gotchas: a marker must **start its line** (indent/bullet tolerated); fenced code blocks and mid-sentence mentions are ignored; the value ends where the other marker begins. `renderTaskStatusProtocol` ships placeholder values and says planning/investigating is not publishing. Plan-only turns and `mode: "plan"` sessions never record a publication state (`planOnlyTurnTaskIds` in `cline-task-session-service`).
- Strippers remove only what Kanban itself injected, so the transcript shows exactly what the user typed.
