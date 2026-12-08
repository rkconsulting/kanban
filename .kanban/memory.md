# Kanban project memory

## Working agreements
- **Plan first:** inspect code, give a concrete plan with exact files/lines/invariants, then stop for explicit approval before writes. Short directives mean *implement, not re-plan*.
- **Report once, then wait.** Silence ≠ approval; treat silence as "waiting", not as a new task. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, or touch files.
- **Duplicated reports are the biggest noise source.** The same long report/plan is routinely re-sent many times per batch (historically 2–14×, typically ~10–14 identical copies, byte-for-byte or near, across consecutive batches). Known payloads, all fully distilled into this memory:
  - **(a) Phantom completion report:** the phantom-"Thinking…" / "Done and validated / Root cause (two layers, both fixed)" report (root cause, files/changes, tests, validation, build note, landing offer).
  - **(b) Land/⇅ memory-divergence diagnosis:** the `land`/`⇅` diagnosis + P1–P10 / B1–B10 / 7-questions plan.
  - **(c) Base-ref display completion report:** "base ref was never rendered" + files, Radix tooltip gotcha, 689/97 validation, land offer.
  - **(d) "Locked in — what your seven answers change" plan:** 3-way LLM memory merge, memory-only push + `--force-with-lease` squash, four settings, revised P0–P10, closing with two asks (yes/no on the lease squash, go-ahead to write).
  - **(e) Land/memory completion report:** "three separate faults, one root cause" + what changed per area + validation + "landing state — needs one action from you" + TODO.md-overwrite and uncommitted-memory flags.
  - All are fully distilled below (see "Land & memory sync", "Agent session lifecycle", "Worktree base ref display", "Commands & validation", "Session state"); no copy adds a new fact.
  - **Do not tally exact copy counts** — the number drifts (earlier ~10–11, recent ~12–13; origin-side runs recorded 12 copies each) and adds no information.
  - Treat every further copy as a **pure no-op**: no re-validation, re-edit, re-report, or re-tally. Assume "another batch/copy of the same" unless content actually differs.
- Expect design input beyond the literal ask: sketch what else belongs, converge; don't implement unasked extras. End plans with behaviour changes needing explicit yes/no and numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when the work ships; move items to Shipped in `TODO.md`.
- **Never commit/push without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked. Land from this worktree with `kanban task land` (`--branch <name>` for a feature branch).
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command. In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never run git in `/Users/rob/dev/projects/kanban`** (the user's checkout). Base-branch sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don't hand-roll it. (The old scratch-checkout cherry-pick fallback is superseded.)
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine (used for the "Thinking…" diagnosis).
- Don't touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- Ask before validation suites, except where an approved plan already authorised them.
- Small-file rule: split rather than grow a file past ~hundreds of lines.
- Mutation-check new tests: confirm each fails without its fix.

## Land & memory sync — implemented, committed; push blocked by the running app
Root cause was three faults sharing one theme: project memory was a second writer on a shared branch with no memory-aware handling anywhere.
- **Failure A — `land` could never succeed twice:** `src/workspace/task-land.ts:117` pushed `HEAD:refs/heads/<base>` with no fetch/integration. The worktree is `--detach`ed from base at time *T*; once anything pushes to `origin/<base>` (another task, an auto-memory commit), HEAD is a non-ancestor → deterministic rejection. `runtime-config.ts:123` then said "run it once more", which can't change HEAD, and the worktree contract forbade manual remedies. `task-land.ts:122` also reported `gitStatus: "uncommitted"` for committed work.
- **Failure B — `⇅` failed "most of the time" because of memory commits:** `project-memory-commit.ts` amended the previous memory commit while unpushed (`isHeadCommitPushed` → `isHeadProjectMemoryCommit`), so the checkout permanently carried exactly one unpushed `.kanban/memory.md` commit → `ahead=1, behind=1` → diverged (`base-branch-divergence-control.tsx:30-33`). `⇅` rebased and hit `.kanban/memory.md` on both sides every time → `reconcile-conflicted`, branch untouched.
- **Second half:** `project-memory-consolidation.ts:180/193` writes then commits, but `commitProjectMemory` **skipped** on `git_operation_in_progress` or `memory_ignored_by_git`, leaving memory dirty/untracked, which blocks the fast-forward ("untracked working tree files would be overwritten"). `git stash push --include-untracked` does not cover ignored files, so the stash ladder couldn't help. Circular: memory blocked sync, sync blocked the memory commit.
- Conclusion: project memory was a conflicting writer on a shared branch by construction; neither `⇅` nor `land` had memory-specific handling.

### Implemented pieces
- **`land` rewrite:** `src/workspace/task-land.ts` (orchestration) + `task-land-commit.ts` (`index.lock`-retrying commit) + `task-land-integration.ts` (fetch → ancestor check → rebase → push, resume, abort, Kanban-file conflict resolution, conflict-marker guard). Non-Kanban conflicts are left **paused** in the worktree with `conflictFiles`; the next `land` resumes; `kanban task land --abort` unwinds. Only the disposable task worktree is rebased — the user checkout never.
- `workspace.landTask` now targets the **card's `baseRef`**, reports honest `gitStatus`, retries integration once on concurrent landings; contract gained `conflicted`/`aborted`/`conflictFiles`/`rebased` + `--abort` (`api-contract.ts`, `api-validation.ts`, `workspace-api.ts`, `commands/task.ts` + help).
- **Memory merge:** `src/memory/project-memory-merge.ts` — model 3-way merge via `sdk-provider-boundary.ts` (`runSdkOneShotCompletion`); `src/memory/*` never imports `@clinebot/*`. Deterministic union only when no model is configured (earlier plan was "keep local copy and let next consolidation reconcile"); over the byte budget uses existing `compactCurrentMemory`. Prompt editable in Settings → Memory via `memory.getPrompts`/`memory.savePrompts`; planned name `memoryMergePrompt`, implemented key `mergePrompt` in `~/.cline/kanban/memory-defaults.json`. The `.git/info/attributes` `merge=union` idea is rejected.
- **Memory-only push:** `src/memory/memory-only-push.ts` — fetch; `git rev-list origin/<base>..HEAD --name-only` ⊆ `.kanban/**`; nothing else between origin and HEAD; fast-forward push. If origin's tip is itself memory-only, squash via amend + `--force-with-lease <exact fetched sha>`, gated on `memorySquashOnOrigin` and on every ahead commit being Kanban's. Caveat: another checkout that already pulled it will diverge — harmless because memory-only divergence auto-rebases.
- **Memory-aware sync:** `memory-path-scope.ts` classifies `.kanban/**` for push *and* divergence; `memory-safe-checkout.ts` carries pending memory through a branch move (wired into `syncBaseBranchCheckout`, `reconcileBaseBranchDivergence`, `landTaskWork`); `project-memory-commit.ts` force-adds ignored-but-tracked memory and still commits a leftover dirty file with no model call. Memory conflicts resolve inside `land`; `⇅` auto-hands conflicting rebases to the agent.
- **Settings, all default on and switchable:** `landAutoRebase`; `autoRebaseMemoryOnlyDivergence` (separate from `autoRebaseDivergedBranch`, which stays default off); `memorySquashOnOrigin`; `agentAssistedBranchReconcile` flipped to on and widened to "resolve a conflicting rebase with an agent" (replaces a separate `landAgentResolve` knob). UI/schema/defaults in `branch-sync-settings-section.tsx`, `runtime-settings-dialog.tsx`, web-ui fixtures.
- **Instructions:** new default commit prompt (conflict loop, no "run it once more", landing is not a perimeter violation), old default registered in `legacy-default-prompt-templates.ts` for migration, `task-worktree-contract.ts` updated, "task branch" → "task worktree" in `task-status-marker.ts` and `git-status-pill.tsx`.
- **Earlier design for non-Kanban conflicts:** a headless Cline pass in the task worktree via `divergence-prompt.ts`, verified with `base-branch-reconcile-land.ts` rules (no operation in progress, clean tree, upstream is an ancestor, commit count unchanged), then pushed. Implemented `land` instead resolves Kanban-file conflicts itself and leaves other conflicts paused; `⇅` keeps/auto-offers "Resolve with agent…".
- **Acceptance criterion:** `land` must never fail or stall on `.kanban/**`; memory conflicts resolve inside `land`; sync carries local memory through a branch move instead of stashing it into a conflict. Keep `consolidationEnabled` on and fix it.
- **Gotcha that bit us:** the always-on Kanban process runs the *old* land code, so it rejects the very commit that fixes it. A land rewrite only takes effect after the running app is rebuilt/restarted.

## Worktree base ref display — implemented, uncommitted
- **Root cause:** the base ref was never *missing*, it was **never rendered**. Task worktrees are `git worktree add --detach`, so `branch` is `null` and every surface degrades to a bare commit hash (`reviewRefLabel = branch ?? headCommit.slice(0,8) ?? "HEAD"`; top bar fell back to `headCommit.slice(0,8) ?? "initializing"`). `card.baseRef` (and its copy in the workspace metadata stream) was already in the browser.
- **New `web-ui/src/components/shared/base-ref-label.tsx`** — `BaseRefLabel`: the ref as plain, selectable text (optional branch glyph, optional `on` prefix, nothing for an empty ref), one shared explanation.
- `board-card.tsx` (covers home board *and* detail sidebar — both mount `BoardCard`): worktree line keeps base ref + head hash, e.g. `…/worktrees/5c807/kanban ⑂ rkc-custom @3f9ab21c (2 files +4 -1)`; a card with no worktree line (backlog, or Done with unknown project path) gets a compact muted `⑂ <baseRef>` row. Static string, no fetch — cards stay O(1).
- `top-bar.tsx`: `on <baseRef>` beside the selected task's ref; label also falls back to `taskWorkspaceInfo.headCommit`, not only the snapshot, so an open task no longer renders "initializing" while its info record already has the head.
- `card-detail-view.tsx`: a `shrink-0` "Worktree base ref" band above the card list; the `ColumnContextPanel` below keeps owning scroll/height.
- **Gotcha:** the Radix `ui/tooltip` **throws without a `TooltipProvider`** — it instantly failed 26 existing card tests. `BaseRefLabel` uses a native `title` instead, matching `git-status-pill.tsx`, so it renders in any row and stays copy-friendly.
- Tests: `base-ref-label.test.tsx` (6) + base-ref cases in `board-card`, `top-bar` (store-mocked metadata), `card-detail-view` (band present/absent, `shrink-0` asserted).
- Docs: `STRUCTURE.md` → new "Worktree base ref" section with invariants; `AGENTS.md` → detached-worktree note. No runtime/server code changed → no runtime restart; UI appears after `npm run web:build` (or `npm run web:dev` from this worktree against the live runtime).

## Commands & validation
- `npm run typecheck`, `npm run lint`, `npx vitest run test/runtime`, `npm --prefix web-ui run typecheck`, web-ui vitest, `biome check` on touched files.
- Latest green: runtime **1027 passed**; web-ui **689 tests / 97 files** + typecheck clean (678 was the pre-base-ref count); biome clean on all 8 base-ref files.
- Landing a task from this worktree: `kanban task land` (commits, pushes to base, fast-forwards the user checkout).

## Session state / open items
- Land/memory rewrite is committed as `6fd0ab37` (59 files) but **push was rejected** — the running Kanban still has the old land code. After the user reconciles/rebuilds and restarts Kanban, re-running `kanban task land` should integrate `origin/rkc-custom` and push for real.
- **`TODO.md` was overwritten** (was ~74 KB of backlog, now this task's phase checklist); recoverable via `git show 8c597b15:TODO.md` — restore only on request.
- `.kanban/memory.md` in the user's checkout has an uncommitted memory change deliberately left for the user.
- Base-ref display work (10 modified + 2 new files) is **not committed**; land offer outstanding, user may prefer `npm run web:dev` first.
