# Kanban project memory

## Working agreements
- **Plan first:** inspect code, give a concrete plan with exact files/lines/invariants, then stop for explicit approval. Short directives mean *implement, not re-plan*.
- **“Inspect only, no write tools” is absolute:** leave the worktree clean; state “no files have been modified” even on plan turns.
- **Report once, then wait.** Silence ≠ approval; silence = waiting, not a new task. Verbatim re-sends are no-ops: don’t re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, touch files, or tally copy counts.
- **Never re-emit a delivered plan/report.** A turn with no new instruction = awaiting approval. If a nudge is needed: one short line — “Still waiting on approval / go-ahead.” Never the body. Plans live in project memory.
- **Duplicated reports are the biggest noise source.** Any copy is a pure no-op: no re-validation, re-edit, re-report, or tally. Assume “another batch of the same” unless content actually differs. Copy counters drift and add no information — don’t keep or update them.
- Expect design input beyond the literal ask: sketch what else belongs, converge; don’t implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move items to Shipped in `TODO.md`.
- **Docs are part of “done”:** `AGENTS.md` (conventions), `STRUCTURE.md` (modules + invariants), `TODO.md` Shipped entry, `IMPLEMENT.md` cleared.
- Don’t touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in “what’s missing from branch” sweeps.
- Ask before validation suites, except where an approved plan already authorised them.
- **Small-file rule:** split rather than grow a file past ~hundreds of lines; extract a shared helper rather than copying a block a third time.
- Mutation-check new tests: confirm each fails without its fix.
- **UX framing rule:** never tell the user to do something they cannot do (e.g. “retry the tool call”). The app repairs and resumes; the user only types a message.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.

## Runtime / build gotchas
- **Runtime staleness (bites every time):** the always-on `kanban` process runs *old* code, so a fix in `src/**` only takes effect after `npm run build` in the user’s checkout + restarting `kanban`. A `web-ui`-only change needs `npm run web:build` + reload, or `npm run web:dev` from this worktree against the live runtime on `KANBAN_RUNTIME_PORT`. Land itself was once rejected by this exact staleness.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.

## Architecture & conventions
- Kanban is a server + web app; runtime changes are server-side unless explicitly UI-only.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user’s main checkout is separate and read-only to agents.
- In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean. Never rewrite/rebase user commits in their main checkout; if diverged, report exact state + fix command.
- **Never move/run git in the user’s checkout** at `/Users/rob/dev/projects/kanban` (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don’t hand-roll it.
- `IMPLEMENT.md` = in-flight plan state (cleared on ship, often landed as an intentionally emptied file); `TODO.md` = backlog with a Shipped section.
- **Known deferred item:** a committed conflict-marker region inside `TODO.md` on `rkc-custom` is unresolved. Until it is its own task, preserve it byte-for-byte (marker count unchanged) when resolving `TODO.md` conflicts — do not “helpfully” clean it up.
- Memory modules: `src/memory/project-memory-merge.ts` (model 3-way merge via `sdk-provider-boundary.ts` `runSdkOneShotCompletion`; deterministic union only when no model configured; over byte budget uses `compactCurrentMemory`; prompt editable in Settings → Memory via `memory.getPrompts`/`memory.savePrompts`, key `mergePrompt` in `~/.cline/kanban/memory-defaults.json`; `.git/info/attributes merge=union` rejected). `src/memory/*` never imports `@clinebot/*`. `memory-only-push.ts` (fetch; `git rev-list origin/<base>..HEAD --name-only` ⊆ `.kanban/**`; fast-forward push; squash via amend + `--force-with-lease <fetched sha>` gated on `memorySquashOnOrigin`). `memory-path-scope.ts`, `memory-safe-checkout.ts`, `project-memory-commit.ts` (force-adds ignored-but-tracked memory; still commits a leftover dirty file with no model call).

## Build, commands & validation
- `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npx vitest run test/runtime`, `npm --prefix web-ui run typecheck`, web-ui vitest, `biome check` on touched files. Suite names: server `npm run test:fast`; web-ui `npx tsc --noEmit` + `npx vitest run`; lint `npx biome check <files>`.
- **Server-side changes are only live after** `npm run build` + restarting `kanban`; always include “rebuild + restart” in hand-off notes. A stale `web-ui/dist` alone only needs `npm run web:build`; UI appears after that or via `npm run web:dev` from this worktree against the live runtime (`KANBAN_RUNTIME_PORT`).
- **Runtime staleness gotcha (bites every time):** the always-on `kanban` process runs whatever code was loaded at startup, so a `src/**` fix does nothing until rebuild + restart. Land itself was once rejected by this exact staleness.
- Pre-commit hook runs **both** biome lint *and* biome format. `biome lint` passing does not guarantee the commit passes — let the formatter reflow **new/edit files**, especially new test files, before the first commit attempt (cost a round-trip). Test suites are per-area; re-run affected suites after formatting fixes.
- Latest green: `npm run test:fast` **1079 passed / 109 files**, web-ui `vitest` **711 passed / 100 files**, `npm run typecheck` clean, `npm run lint` clean (651 files), web-ui `tsc --noEmit` clean, `biome check` clean on touched files. Superseded counts: post-`89b59567` `test:fast` 1062 / web suite 710; runtime 1060/108 + web-ui 700/98; 1027 runtime; 689/97; 678 pre-base-ref. The `rkc-custom` landing task reported 1019 green — branch-specific, not a regression signal.

## Landing & divergence
### `land` rewrite — `6fd0ab37`, 59 files (landed)
- `src/workspace/task-land.ts` (orchestration) + `task-land-commit.ts` (`index.lock`-retrying commit) + `task-land-integration.ts` (fetch → ancestor check → rebase → push, resume, abort, Kanban-file conflict resolution, conflict-marker guard). Only the disposable task worktree is rebased — never the user checkout.
- Non-Kanban conflicts are left **paused** in the worktree with `conflictFiles`; the next `land` resumes; `--abort` unwinds.
- `workspace.landTask` targets the **card’s `baseRef`**, reports honest `gitStatus`, retries integration once on concurrent landings; contract gained `conflicted`/`aborted`/`conflictFiles`/`rebased` + `--abort` (`api-contract.ts`, `api-validation.ts`, `workspace-api.ts`, `commands/task.ts` + help). Also fixed the old `gitStatus: "uncommitted"`-for-committed-work bug and the “run it once more” runtime message.
- Settings, default on and switchable: `landAutoRebase`; `autoRebaseMemoryOnlyDivergence` (separate from `autoRebaseDivergedBranch`, default off); `memorySquashOnOrigin`; `agentAssistedBranchReconcile` (widened to “resolve a conflicting rebase with an agent”, replaces a separate `landAgentResolve`). UI/schema in `branch-sync-settings-section.tsx`, `runtime-settings-dialog.tsx`, web-ui fixtures.
- Instructions: new default commit prompt (conflict loop, no “run it once more”, landing is not a perimeter violation), old default registered in `legacy-default-prompt-templates.ts`, `task-worktree-contract.ts` updated, “task branch” → “task worktree” in `task-status-marker.ts` / `git-status-pill.tsx`.
- **Acceptance criterion:** `land` must never fail or stall on `.kanban/**`; memory conflicts resolve inside `land`; sync carries local memory through a branch move instead of stashing it into a conflict. Keep `consolidationEnabled` on and fix it. Memory-only divergence auto-rebases; `⇅` hands conflicting rebases to the agent.

### Operating notes
- **Commands:** never commit/push/land without explicit go-ahead; landing is the user’s call, and leave the branch untouched for visual verification if asked. When approved, agents commit in the worktree and stop. Hand-run `fetch`/`rebase`/`cherry-pick`/`push` is forbidden unless the user explicitly authorises that specific operation; no force-push, ever.
- **Land from this worktree with `kanban task land`** (`--branch <name>` for a feature branch): commits/squashes, integrates, pushes to base, fast-forwards the user checkout; `kanban task land --abort` unwinds a paused integration. **Active branch here is `rkc-custom`** (not `main`); `--branch` reflects that.
- **`land` can outrun the 30 s command limit** mid-integration and leave a paused rebase (common trigger: `.kanban/memory.md` conflict). Just retry `kanban task land` — it resumes; no hand-run git.
- Kanban’s own `resolveKanbanFileConflicts` → `mergeProjectMemoryContent` merges `.kanban/memory.md` during integration, and may run more than once if a sibling task lands on `rkc-custom` mid-flight (seen: `36a64c78` → `079f31b6` → …).
- **Paused land on overlapping files** (base moved due to a sibling landing): keep both shipped sections in `IMPLEMENT.md`/`TODO.md` (ours on top), take base’s rewritten default-base-ref tests in `card-detail-view.test.tsx`, re-apply the resurrect tests / our test changes, `git add`, re-run `land` → it resumes and pushes. Plan-file conflicts are resolved additively.
- **Memory regression gotcha:** an integration can replace `.kanban/memory.md` with an older consolidation commit (seen: `867c170a` rewrote the ~86-line memory back to ~50 lines; `3af5ad51` carried it forward). A merged, conflict-free memory sitting staged in the worktree is published by one more `kanban task land` (memory-only commit, no history rewrite); otherwise the next automatic consolidation re-derives it from the intact archive.

### Failure mode & diagnosis
- **Most common failure:** another task landed on the same branch first. Every task adds a *memory commit* plus a *task commit*, so concurrent tasks fork from the same shared base and each go **2 ahead / 2 behind**. The pushed tip must **contain** `origin/<base>`; otherwise git refuses — not a lock, not credentials, not a broken tool.
- Diagnose once: compare `origin/<base>` tip against the worktree’s base commit; if neither is an ancestor of the other, the push is deterministic and retrying cannot help. Retry at most twice, a few seconds apart, only to confirm a non-fast-forward, then stop and report. Don’t loop on a stale-code `land` either: rebuild/restart first.
- **A failed push must not touch the user’s checkout.** Report the commit SHA, both tips, pushed yes/no, local-checkout state, and what remains for the human — plainly, including when work is committed but nothing reached `origin`. One report, no repeats.
- The branch model means **two concurrent tasks on one base will always fork** — expect the 2-ahead/2-behind pattern in parallel-task sessions.

## Status
- **Open plan (do not repost): new-task dialog / prompt-composer sizing.** Delivered, never approved, no files modified, no further instruction since. Nothing else awaiting approval; no other open plans.
  - Shape if approved: `task-create-dialog.tsx:488` `max-w-2xl` → `!max-w-3xl` (`cn` is a plain join, not `tailwind-merge`, so the `!` prefix is required — established pattern in `runtime-settings-dialog.tsx` / `project-memory-dialog.tsx`); `task-prompt-composer.tsx` gains optional `minHeight`/`maxHeight` props defaulting to `COMPOSER_MIN_HEIGHT = 80` / `TEXTAREA_MAX_HEIGHT = 200`, threaded through **both** the JS clamp in `autoResizeTextarea` and the inline style; dialog passes `140/320`, `task-inline-create-card.tsx` passes nothing (backlog column ~360 px wide). Plus one `STRUCTURE.md` invariant, one `AGENTS.md` line, and inline-style assertions in `task-create-dialog.test.tsx` / `task-inline-create-card.test.tsx`.
  - Rejected: `resize: vertical` (auto-resize clobbers it), measurement-based fill, raising `max-h-[85vh]`, viewport-relative `maxHeight`.
  - Open questions: 3xl vs `!max-w-[820px]` (**3xl**), 140/320 vs 160/400 (**140/320**), run tsc + 2 vitest files + biome (**yes**), visual `web:dev` check (**only if wanted**).
- HEAD / `origin/rkc-custom` = **`1dda83ac`**, which **contains** `d24d21a6` (dangling-`tool_use` repair); the trailing commit is the background project-memory pass. Worktree clean; no hand-run git.
- **Accent `Open Feature Branch` landed** at `3af5ad51` (pushed to `origin/rkc-custom`, origin == local `rkc-custom` == HEAD, user checkout fast-forwarded). That commit contains exactly 7 files: button variant, action row, test, `AGENTS.md`, `STRUCTURE.md`, `TODO.md`, `IMPLEMENT.md`. The land paused once on the 30 s limit (memory conflict), resumed on retry, and merged memory twice via a sibling landing.
- **Dangling-`tool_use` automatic repair landed** at `d24d21a6` (pushed); accent work came on top.
- Earlier: all three initial workstreams landed via `kanban task land`, commit **`89b59567`** (“Landed”, pushed). First attempt paused on three overlapping files (base had moved, sibling landings); resolution
