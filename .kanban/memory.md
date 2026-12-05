# Kanban — project memory

## Repo overview

- Kanban (research preview, Apache-2.0, `cline/kanban`): long-lived local Node runtime + browser control client for running many CLI coding agents in parallel. Each task card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Layout: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React + Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context), `scripts/` (build/dev/dogfood).
- Entry point is `src/cli.ts` — there is **no** `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory.ts`, `memory-project.ts`, `memory-global.ts`, `memory-archive.ts`, `memory-shared.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- Read before nontrivial work: `STRUCTURE.md` (architecture, Cline SDK boundary, shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md` (records the sandbox-escape incident behind the task-worktree contract). `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md` and `.plan/` exist **only in this fork**; upstream tracks `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` and its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated) with the active track at the top. Read it before proposing rework — the feature may already exist.
- `IMPLEMENT.md` holds the active implementation design; when idle it reads "No active implementation task."
- `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, and only via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import the SDK — LLM passes go through `sdk-provider-boundary.ts`.

## Dev commands

- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must pass before a PR. `npm run test:fast` runs in the husky pre-commit hook.
- Targeted verification: `npx vitest run test/runtime/memory` (memory suite), `npx vitest run test/runtime/terminal test/runtime/cline-sdk` (session/adapter seams), `npx tsc -p tsconfig.json --noEmit`.
- Lint/format is **Biome** (`npx @biomejs/biome check .`); `check --write .` applies safe fixes only and is the normal way to clear formatting drift before re-checking.
- Task worktrees live at `~/.cline/worktrees/<shortid>/kanban` with `node_modules` and `dist` symlinked to the main checkout (`/Users/rob/dev/projects/kanban/...`), so no per-task installs. Run commands from the worktree path the task gives you, not the main checkout.
- Full `test:fast` is ~867 tests / 82 files and runs in a few seconds; use it as the broad signal, not just the targeted dirs.
- For one-off renderer checks, write a throwaway `tsx` script under `/tmp` (e.g. `npx tsx /tmp/smoke-global-memory.mts`) rather than committing scratch tests.
- CLI smoke tests: point `HOME` at a temp dir containing a hand-written `~/.cline/kanban/workspaces/index.json` (`{version, entries, repoPathToId}`) plus fake project dirs, then run `HOME=/tmp/... npx tsx src/cli.ts memory alias …`. Exercises the real index/render path without touching the user's machine.

## Session usage & cost

- SDK `usage` event is scoped to **one agent run**, not the session: core builds a fresh agent runtime each turn, so `totalCost`/`totalInputTokens` restart at zero while `cost`/`inputTokens`/`outputTokens`/cache fields are per-call deltas. True session total only exists in core's `usageBySession` (pers
