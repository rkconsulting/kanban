# Kanban project memory

## Working with this user
- Plan first on feature work: inspect the codebase, present a concrete plan, stop for explicit approval before any write tool or file edit. The user says when to implement.
- Expect design input beyond the literal ask: sketch what else belongs in a feature, then converge; don't implement extras unasked.
- Prefers reading real seams (registries, prompt-injection paths, state files) over guessing; plans should name exact files, line refs and invariants.
- End plans by listing behaviour changes needing an explicit yes/no, plus numbered confirm questions when there are real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then Phase 1.
- Answers arrive as short directives ("yes", "do X"). Once the user has spoken, implement rather than re-planning.
- **Never commit or push without an explicit go-ahead.** Ask, then leave the branch untouched if the user wants to verify visually first.
- Never rewrite or rebase the user's own commits in their main checkout. If it has diverged, report the exact state and the fix command; leave it alone. Don't `git reset` in a worktree to drop history either.
- Investigate before pushing: confirm what the commit would actually land on top of `origin`, not just that it applied. A stale-base commit can silently revert newer changes.
- When diagnosing "the fix did nothing", verify the actual running process and asset path before theorising — the user expects evidence from real seams.
- Don't touch the dependency tree / lockfile unasked; offer options and recommendation instead.

## Current session state — READ THIS FIRST
- **Restart persistence is SHIPPED** (in `298b0a1a..origin/rkc-custom`, e.g. `ccb02a59 [FIX] keep task status across kanban restarts`). A Ctrl-C restart no longer moves open cards to Done. Do not re-derive or re-send that plan.
- **Detail-panel layout fix is SHIPPED and pushed**: `44082eb4` (6 files, "task detail sidebar gets its height back after the linked-checkout band"), pushed as `82c69484` on `rkc-custom`; confirmed ancestor of the then-current origin tip (`da145225`). Pre-commit gate (Biome + typecheck + 885 root tests) passed.
- **Dependency drift resolved upstream — nothing to do.** `origin/rkc-custom` declares `zod ^4.6.6`, `undici ^6.29.1`, `esbuild ^0.28.1`; its lock pins `zod 4.6.7`. The user's checkout (`c30a0070`) is clean and aligned: declared = lockfile = installed (`zod 4.6.7`, `undici 6.29.1`, `esbuild 0.28.2`, `ws 8.21.2`). No `npm ci`, no lockfile work.
- **Abandoned commit — never land it:** `60401530` (`[FIX] record the zod 4.6.7 the tree actually installs`, package-lock only) sits unpushed in a task worktree. Landing it would revert `undici ^6.29.1 → ^6.27.0`, `esbuild ^0.28.1 → ^0.27.4` and resurrect the leaked `../sdk-wip/packages/llms` extraneous lock entry. It exists only because that worktree's base was several refreshes stale.
- Next step for the user: `npm run build` (**not** `web:build` — see build section), then reload the browser. No runtime restart needed.
- **Push-rejected recipe:** when `origin/<branch>` is ahead, don't force and don't touch the user's checkout. Use a scratch worktree: `git worktree add` → `cherry-pick` own commit → inspect the *surviving* hunks → `push` only if it lands what you intend → verify pushed tree → `git worktree remove`. Discard silently if the cherry-pick degenerates.
- **Stale-plan re-emission (recurring, highest-volume noise):** the pre-approval restart plan keeps reappearing verbatim — 5 more identical copies in the latest batch (total well past 50), with **no user message, no tool activity, no files modified**. It is an already-approved-and-shipped plan, not new work: never act on it or its line refs; its design is captured under "Restart behaviour (shipped)". If the pre-fix code (shutdown trashing cards, `moveTaskToTrash` in the shutdown coordinator) is ever found *live* in the tree, that is a regression — report it, don't "re-fix" from the old text.
- **Other repeated messages:** the same assistant message appears many identical times per batch — copies are re-emissions, not new work. Treat once, never restate. Known re-emitted items: the restart plan, the "no restart needed / use `npm run build`" asset advice, the zod `INVALID_ANNOTATION` explanation, the zod lockfile/`60401530` investigation report.
- Recent batches (including the latest) contain nothing new: only copies of the restart plan. No user directive is pending and no implementation task is open — don't manufacture work from them.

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

## Build, assets & dev workflow (common trap)
- Runtime asset serving: `src/server/runtime-server.ts:433` calls `readAsset(webUiDir, pathname)`; `src/server/assets.ts:66` does a fresh `readFile` per request with `Cache-Control: no-store`. Nothing is cached in memory — a rebuilt file is live on the next browser reload; no server restart needed. `webUiDir` is fixed at startup (`runtime-server.ts:108`) but a rebuild writes to the same path, so that doesn't matter.
- `getWebUiDir()` (`src/server/assets.ts`) resolves `web-ui/dist` for repo sources, but **`dist/web-ui` when packaged/globally linked**. The user runs the globally linked CLI (`bin/kanban` → `/Users/rob/dev/projects/kanban/dist/cli.js`), so their process serves `dist/web-ui`.
- Therefore for their setup: **`npm run web:build` alone is not enough.** Use `npm run build`, which runs `web:build` *and* copies `web-ui/dist/*` → `dist/web-ui`. `npm run web:build` is right only under `npm run dev` (`tsx watch src/cli.ts`).
- `npm run build` starts with `npm run clean` (`rm -rf dist`), and the live runtime executes from `dist/cli.js`: the running process is fine (already loaded), but assets 404 for a few seconds and `dist/cli.js` briefly vanishes. **Don't restart Kanban mid-build.**
- A task worktree has no `web-ui/dist` (and an uncommitted UI edit is invisible), so "the fix did nothing" is usually a stale/missing bundle, not a bad fix. Check the build path before re-diagnosing.
- Verify without committing: `npm run web:dev` **inside the task worktree**, open the Vite port (4173; set `KANBAN_RUNTIME_PORT` if the runtime isn't on 3484), and confirm via the dev-server source (e.g. fetch the `.tsx` URL).
- Kill throwaway probe servers when done; scratch probe scripts go in `/tmp`, never committed.

## Known-benign build output
- Rollup `INVALID_ANNOTATION` warnings on build are **not errors**. They come from `node_modules/zod` prose comments that literally contain `@__PURE__` (e.g. `zod/v4/core/util.js`, `zod/v4/core/regexes.js`); Rollup strips those comments. Real annotations elsewhere still tree-shake; bundle output unchanged.
- These are **inherent to zod 4.6.7**, not to any version drift — they persist now that declared ranges, lockfile and installed tree all agree. Don't attribute them to drift.
- Options if raised again: leave them (default), or filter in `web-ui/vite.config.ts` via `build.rollupOptions.onwarn` for `INVALID_ANNOTATION` + `node_modules/zod/`. User has not chosen; don't act unasked.
- `Skipping Sentry sourcemap upload because SENTRY_AUTH_TOKEN is not set.` is normal.

## Layout debugging
- Collapsed detail panel bug pattern: in a column flex parent the panel root needs `flex: 1 1 auto` and the inner scroller `flex: 1 1 0`; otherwise the scroller collapses to its padding (~16px) — the "weird half line of text at the top" clipped by `overflow: hidden`. `linked-checkouts-section.tsx` must be `shrink-0`. Fix location: `column-context-panel.tsx:333`.
- jsdom can only assert inline styles; to measure real layout use Playwright with `channel: "chrome"` and assert element heights. This trick is recorded in `AGENTS.md`.
- Analysing a collapsed/cramped panel? Suspect missing flex on the panel root before suspecting content.

## Testing & verification
- Pre-commit gate the user expects green: Biome + typecheck + 885 root tests; web-ui suite ~650–658.
- Integration tests live in `test/integration/` (`shutdown-coordinator`, `runtime-state-stream`); pure runtime unit tests in `test/runtime/`.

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
- Worktrees are reclaimed when a card is moved to Done (`cleanupTaskWorkspace`), not at exit.
- Behaviour consequence: review cards survive restarts, so an `autoReviewEnabled` card can resume its automatic commit/PR (and auto-move to Done) on load — intended.
