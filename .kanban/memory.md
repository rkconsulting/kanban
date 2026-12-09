# Kanban project memory

## Working agreements
- **Plan first:** inspect code, give a concrete plan naming exact files/lines/invariants, then stop for explicit approval. Short directives mean **implement, don't re-plan**.
- **"Inspect only, no write tools" is absolute:** leave the worktree clean; state "no files have been modified" even on plan turns.
- **Report once, then wait.** Silence ≠ approval; treat it as waiting, not a new task. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, re-trace, reformat, re-paste evidence, touch files, or tally copy counts. If a nudge is needed: one short line — "Still waiting on approval / go-ahead." Never the body. Plans live in project memory.
- **Never re-emit a delivered plan or report.** A turn with no new instruction = awaiting approval. Assume "another batch of the same" unless content actually differs. Known fully distilled payloads, none to repost:
  - Phantom "Thinking…" completion report ("Done and validated / Root cause (two layers, both fixed)").
  - Land/⇅ memory-divergence diagnosis + P1–P10 / B1–B10 / 7-questions plan.
  - Base-ref display completion report ("base ref was never rendered").
  - "Locked in — what your seven answers change" plan (3-way LLM memory merge, memory-only push + `--force-with-lease` squash, four settings, revised P0–P10).
  - Land/memory completion report ("three separate faults, one root cause") + landing-state ask + TODO.md-overwrite / uncommitted-memory flags.
  - Land rewrite landed (`6fd0ab37`, 59 files) with push-rejected design; the "Actual reason" non-fast-forward report (`660ca7be`, base `a9edb5af`, ours `7c2af7fb` memory + `660ca7be`, theirs `b8533467` + `2e4e5453` = 2 ahead / 2 behind, cherry-pick remedy, "go ahead with the cherry-pick" ask).
  - Blocked-landing diagnosis for `660ca7be` — resolved, approved, executed; don't re-diagnose or re-offer.
  - Landed report "cherry-pick onto the live tip worked": `660ca7be` → `25ec2d26`, fast-forward `0b062f0a..25ec2d26`, checkout skipped at `51ed6794`.
  - Dangling-`tool_use` diagnosis + repair plan (original 4-part and 5-part variants; the 5-part version arrived verbatim ~7× in one batch and again later — all no-ops).
  - "That message is the missing half of the picture" 5-part follow-up (same batch, ~7× verbatim, plus repeats; no-op).
  - Accent-variant / `Open Feature Branch` button completion report (re-sent; no-op).
  - New-task dialog / prompt-composer sizing plan (awaiting approval; do not repost).
- **Do not tally exact copy counts** — the number drifts and adds no information. Any copy is a pure no-op: no re-validation, re-edit, re-report.
- Expect design input beyond the literal ask: sketch what else belongs and converge; don't implement unasked extras. End **new** plans with an explicit yes/no behaviour-change list + numbered open questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when work ships; move items to Shipped in `TODO.md`.
- Ask before validation suites unless an approved plan already authorised them.
- **Small-file rule:** split rather than grow a file past ~hundreds of lines; extract a shared helper rather than copying a block a third time.
- Mutation-check new tests: confirm each fails without its fix.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- Don't touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- **Never commit/push/land without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked. When approved, agents commit in the worktree and stop.
- Hand-run `fetch` / `rebase` / `cherry-pick` / `push` is forbidden unless the user explicitly authorises that specific operation (e.g. "go ahead with the cherry-pick"). **No force-push, ever.**
- **Land from this worktree with `kanban task land`** (`--branch <name>` for a feature branch): commits/squashes, integrates, pushes to base, fast-forwards the user checkout; `kanban task land --abort` unwinds a paused integration.
- **Active branch here is `rkc-custom`** (not `main`); `--branch` reflects that.

## Hard rules (`AGENTS.md`)
- **No monkey-patching `node_modules`.**
- **No retry loop around SDK `send`.**
- **No silent no-ops** — surface anything dropped/skipped (e.g. system note in transcript).
- A resolved send is **not delivered** until the pending queue proves it.
- **Never bypass the pre-commit hook** — no `--no-verify`, never delete the `.git` lock file. Fix the underlying issue.

## Architecture & conventions
- Kanban is a server + web app; runtime changes are server-side unless explicitly UI-only.
- Task-scoped work happens in a git worktree (`git worktree add --detach`, so `branch` is `null`); the user's main checkout is separate and read-only to agents.
- In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean. Never rewrite/rebase user commits in their main checkout; if diverged, report exact state + fix command.
- **Never move/run git in the user's checkout** at `/Users/rob/dev/projects/kanban` (no pull, fast-forward, reset, or git there). Base sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don't hand-roll it.
- `IMPLEMENT.md` = in-flight plan state (cleared on ship, often landed as an intentionally emptied file); `TODO.md` = backlog with a Shipped section.
- **Known deferred item:** a committed conflict-marker region inside `TODO.md` on `rkc-custom` is unresolved. Until it is its own task, preserve it byte-for-byte (marker count unchanged) when resolving `TODO.md` conflicts — do not "helpfully" clean it up.
- Memory modules: `src/memory/project-memory-merge.ts` (model 3-way merge via `sdk-provider-boundary.ts` `runSdkOneShotCompletion`; deterministic union only when no model configured; over byte budget uses `compactCurrentMemory`; prompt editable in Settings → Memory via `memory.getPrompts`/`memory.savePrompts`, key `mergePrompt` in `~/.cline/kanban/memory-defaults.json`; `.git/info/attributes merge=union` rejected). `src/memory/*` never imports `@clinebot/*`. `memory-only-push.ts` (fetch; `git rev-list origin/<base>..HEAD --name-only` ⊆ `.kanban/**`; fast-forward push; squash via amend + `--force-with-lease <fetched sha>` gated on `memorySquashOnOrigin`). `memory-path-scope.ts`, `memory-safe-checkout.ts`, `project-memory-commit.ts` (force-adds ignored-but-tracked memory; still commits a leftover dirty file with no model call).

## Build, commands & validation
- `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npx vitest run test/runtime`, `npm --prefix web-ui run typecheck`, web-ui vitest, `biome check` on touched files. Suite names: server `npm run test:fast`; web-ui `npx tsc --noEmit` + `npx vitest run`; lint `npx biome check <files>`.
- **Server-side changes are only live after** `npm run build` + restarting `kanban`; always include "rebuild + restart" in hand-off notes. A stale `web-ui/dist` alone only needs `npm run web:build`; UI appears after that or via `npm run web:dev` from this worktree against the live runtime (`KANBAN_RUNTIME_PORT`).
- **Runtime staleness gotcha (bites every time):** the always-on `kanban` process runs whatever code was loaded at startup, so a `src/**` fix does nothing until rebuild + restart. Land itself was once rejected by this exact staleness.
- Pre-commit hook runs **both** biome lint *and* biome format. `biome lint` passing does not guarantee the commit passes — let the formatter reflow **new/edit files**, especially new test files, before the first commit attempt (cost a round-trip). Test suites are per-area; re-run affected suites after formatting fixes.
- Latest green: post-`89b59567` `npm run test:fast` **1062 passed**, web suite **710 passed**, web-ui typecheck clean; accent work **711 passed / 100 files**, `tsc --noEmit` clean, biome clean. Older counts (runtime 1060/108 + web-ui 700/98 per `test:fast`, 1027 runtime, 689/97, 678 pre-base-ref) are superseded. The `rkc-custom` landing task reported 1019 tests green — branch-specific, not a regression signal.

## Landing & divergence
### `land` rewrite — `6fd0ab37`, 59 files (landed)
- `src/workspace/task-land.ts` (orchestration) + `task-land-commit.ts` (`index.lock`-retrying commit) + `task-land-integration.ts` (fetch → ancestor check → rebase → push, resume, abort, Kanban-file conflict resolution, conflict-marker guard). Only the disposable task worktree is rebased — never the user checkout.
- Non-Kanban conflicts are left **paused** in the worktree with `conflictFiles`; the next `land` resumes; `--abort` unwinds.
- `workspace.landTask` targets the **card's `baseRef`**, reports honest `gitStatus`, retries integration once on concurrent landings; contract gained `conflicted`/`aborted`/`conflictFiles`/`rebased` + `--abort` (`api-contract.ts`, `api-validation.ts`, `workspace-api.ts`, `commands/task.ts` + help). Also fixed the old `gitStatus: "uncommitted"`-for-committed-work bug and the "run it once more" runtime message.
- Settings, default on and switchable: `landAutoRebase`; `autoRebaseMemoryOnlyDivergence` (separate from `autoRebaseDivergedBranch`, default off); `memorySquashOnOrigin`; `agentAssistedBranchReconcile` (widened to "resolve a conflicting rebase with an agent", replaces a separate `landAgentResolve`). UI/schema in `branch-sync-settings-section.tsx`, `runtime-settings-dialog.tsx`, web-ui fixtures.
- Instructions: new default commit prompt (conflict loop, no "run it once more", landing is not a perimeter violation), old default registered in `legacy-default-prompt-templates.ts`, `task-worktree-contract.ts` updated, "task branch" → "task worktree" in `task-status-marker.ts` / `git-status-pill.tsx`.
- **Acceptance criterion:** `land` must never fail or stall on `.kanban/**`; memory conflicts resolve inside `land`; sync carries local memory through a branch move instead of stashing it into a conflict. Keep `consolidationEnabled` on and fix it. Memory-only divergence auto-rebases; `⇅` hands conflicting rebases to the agent.

### Failure mode & diagnosis
- **Most common failure:** another task landed on the same branch first. Every task adds a *memory commit* plus a *task commit*, so concurrent tasks fork from the same shared base and each go **2 ahead / 2 behind**. The pushed tip must **contain** `origin/<base>`; otherwise git refuses — not a lock, not credentials, not a broken tool.
- Diagnose once: compare `origin/<base>` tip against the worktree's base commit; if neither is an ancestor of the other, the push is deterministic and retrying cannot help. Retry at most twice, a few seconds apart, only to confirm a non-fast-forward, then stop and report. Don't loop on a stale-code `land` either: rebuild/restart first.
- **A failed push must not touch the user's checkout.** Report the commit SHA, both tips, pushed yes/no, local-checkout state, and what remains for the human — plainly, including when work is committed but nothing reached `origin`. One report, no repeats.
- The branch model means **two concurrent tasks on one base will always fork** — expect the 2-ahead/2-behind pattern in parallel-task sessions.
- Root cause of the old permanent divergence: `project-m
