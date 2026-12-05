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
- **Stale-plan re-emission (recurring, highest-volume noise):** the pre-approval restart plan keeps reappearing verbatim — 5 more identical copies in the latest batch (total well past 60), with **no user message, no tool activity, no files modified**. Recognize it by: `# Root cause (verified in code)` → the SIGINT/shutdown-coordinator call chain → "Phase 1/2/3" → four "Please confirm" questions. It is an already-approved-and-shipped plan, not new work: **never answer its confirm questions, never act on it or its line refs**; its design is captured under "Restart behaviour (shipped)". If the pre-fix code (shutdown trashing cards, `moveTaskToTrash` in the shutdown coordinator) is ever found *live* in the tree, that is a regression — report it, don't "re-fix" from the old text.
- **Other repeated messages:** the same assistant message appears many identical times per batch — copies are re-emissions, not new work. Treat once, never restate. Known re-emitted items: the restart plan, the "no restart needed / use `npm run build`" asset advice, the zod `INVALID_ANNOTATION` explanation, the zod lockfile/`60401530` investigation report.
- Recent batches (including the latest) contain nothing new: only copies of the restart plan. No user directive is pending and no implementation task is open — don't manufacture work from them.

## Repo & architecture
- Kanban (research preview, Apache-2.0, `cline/kanban`): long-lived local Node runtime + browser control client for running many CLI coding agents in parallel. Each card gets its own git worktree + agent session; state streams to the web UI over websocket (no polling).
- Layout: `src/` runtime (CLI, tRPC, git, terminals, Cline SDK boundary), `web-ui/` React + Vite, `packages/desktop/`, `test/` vitest, `docs/`, `.plan/` active plans + change context, `scripts/` build/dev/dogfood. `docs/` holds only `architecture.md` + `README.md`.
- Entry point `src/cli.ts`; there is no `src/cli/` directory. `src/` subdirs: `commands/` (`task.ts`, `memory*.ts`, `hooks.ts`, `hook-events/`), `prompts/`, `workspace/`, `cline-sdk/`, `core/`, `state/`, `trpc/`, `server/`, `memory/`, `projects/`, `terminal/`, `auto-continue/`, `config/`, `fs/`, `security/`, `telemetry/`, `update/`.
- `src/memory/` contains only `project-memory-*` modules (`paths`, `store`, `prompt`, `injection`, `archive`, `consolidation`, `scheduler`, `settings`, `commit`); global-memory command/store code lives elsewhere (e.g. `src/commands/memory-global.ts`).
- Read before nontrivial work: `STRUCTURE.md` (architecture, SDK boundary, shutdown invariants, task worktrees), `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md`, `TODO.md`, `IMPLEMENT.md`. `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`, `.plan/` exist only in this fork; upstream has `AGENTS.md`, `DEVELOPMENT.md`, `CONTRIBUTING.md` + its own `.plan/`.
- `TODO.md` doubles as a shipped changelog (root cause, modules touched, tests/docs updated), active track
