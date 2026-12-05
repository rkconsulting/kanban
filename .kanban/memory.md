# Project Memory

## Repo overview

- Kanban (research preview, Apache-2.0, `cline/kanban`): local long-lived Node runtime + browser control client for running many CLI coding agents in parallel. Each task card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Top level: `src/` (runtime: CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` (React + Vite), `packages/desktop/`, `test/` (vitest), `docs/`, `.plan/` (active plans + change context), `scripts/` (build/dev/dogfood).
- Entry point is `src/cli.ts` — there is **no** `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- Read before nontrivial work: `STRUCTURE.md` (architecture, Cline SDK boundary, shutdown invariants), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md` (records the sandbox-escape incident behind the task-worktree contract). `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md` and `.plan/` exist **only in this fork**; upstream tracks `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` and its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated) with the active track at the top. Read it before proposing rework — the feature may already exist.
- `IMPLEMENT.md` holds the active implementation design; when idle it reads "No active implementation task."
- `src/cline-sdk/` is the only area allowed to import `@clinebot/*`, and only via `sdk-provider-boundary.ts` / `sdk-runtime-boundary.ts`. `src/memory/*` must never import the SDK — nothing there needs it.

## Dev commands

- `npm run dev` (backend watch), `npm run web:dev` (Vite, separate terminal).
- `npm run check` = lint + typecheck + tests; `npm run build` = full production build. Both must pass before a PR. `npm run test:fast` runs in the husky pre-commit hook.
- Targeted verification: `npx vitest run test/runtime/memory` (memory suite), `npx vitest run test/runtime/terminal test/runtime/cline-sdk` (session/adapter seams), `npx tsc -p tsconfig.json --noEmit`.
- Task worktrees live at `~/.cline/worktrees/<shortid>/kanban` with `node_modules` and `dist` symlinked to main checkout (`/Users/rob/dev/projects/kanban/...`), so no per-task installs.

## Session usage & cost

- SDK `usage` event is scoped to **one agent run**, not the session: core builds a fresh agent runtime each turn, so `totalCost`/`totalInputTokens` restart at zero while `cost`/`inputTokens`/`outputTokens`/cache fields are per-call deltas. True session total only exists in core's `usageBySession` (persisted as `metadata.totalCost`) and is never emitted. `buildUsageSummaryPatch` in `src/cline-sdk/cline-event-adapter.ts` accumulates the deltas; context size stays per-call `inputTokens`.
- Kanban never computes cost from a pricing table. `usage.totalCostUsd` stays `null` if the provider reports none; `components/shared/task-cost-pill.tsx` hides entirely rather than showing `$0.00` (sub-cent renders `<$0.01`). Every spend surface (board card, detail sidebar, chat composer) renders that one pill via `resolveTaskCostDisplay` (`web-ui/src/utils/task-cost.ts`) — same carried + session + auto-continue total everywhere.

## web-ui styling

- `web-ui/src/components/ui/cn.ts` is a plain `join`, **not** `tailwind-merge`: conflicting utilities resolve by stylesheet order, not class order. Never override a `Button` `size` preset with same-property classes (e.g. `px-*`); omit the conflicting class or pass no preset.

## API surface & session plumbing

- `src/core/api-contract.ts` holds shared zod schemas + inferred types: `runtimeTaskSessionSummarySchema` (includes `reported
