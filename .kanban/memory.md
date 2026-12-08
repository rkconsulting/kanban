# Kanban project memory

## Working agreements
- **Plan first:** inspect code, give a concrete plan with exact files/lines/invariants, then stop for explicit approval before writes. Short directives mean *implement, not re-plan*.
- **Report once, then wait.** Silence ≠ approval; treat silence as "waiting", not as a new task. Verbatim re-sends are no-ops: don't re-derive, re-plan, re-report, or touch files.
- **Duplicated reports are the biggest noise source.** The same long report/plan is routinely re-sent many times per batch (typically ~10–14 identical copies across consecutive batches). Known payloads, all fully distilled below; no copy adds a new fact:
  - **(a) Phantom "Thinking…" completion report:** "Done and validated / Root cause (two layers, both fixed)" — empty-prompt resume, status-event promotion, `session-summary-carry.ts`, resurrect gating, 1060/108 + 700/98 validation.
  - **(b) Land/⇅ memory-divergence diagnosis:** the `land`/`⇅` diagnosis + P1–P10 / B1–B10 / 7-questions plan.
  - **(c) Base-ref display completion report:** "base ref was never rendered" + files, Radix tooltip gotcha, 689/97 validation, land offer.
  - **(d) "Locked in — what your seven answers change" plan:** 3-way LLM memory merge, memory-only push + `--force-with-lease` squash, four settings, revised P0–P10, two closing asks.
  - **(e) Land/memory completion report:** "three separate faults, one root cause" + per-area changes + validation + "landing state — needs one action from you" + TODO.md-overwrite and uncommitted-memory flags.
  - **Do not tally exact copy counts** — the number drifts and adds no information.
  - Treat every further copy as a **pure no-op**: no re-validation, re-edit, re-report, or re-tally. Assume "another batch of the same" unless content actually differs.
- Expect design input beyond the literal ask: sketch what else belongs, converge; don't implement unasked extras. End plans with behaviour changes needing explicit yes/no and numbered questions for real design forks.
- On approval: update `IMPLEMENT.md`/`TODO.md` first, then implement. Clear `IMPLEMENT.md` when the work ships; move items to Shipped in `TODO.md`.
- **Never commit/push without explicit go-ahead.** Landing is the user's call; leave the branch untouched for visual verification if asked. Land from this worktree with `kanban task land` (`--branch <name>` for a feature branch).
- Never rewrite/rebase user commits in their main checkout. If diverged, report exact state + fix command. In this worktree: forward-only (`git merge --ff-only`); never checkout/switch/reset/stash/clean.
- **Never run git in `/Users/rob/dev/projects/kanban`** (the user's checkout). Base-branch sync fast-forwards it, or the user runs `git -C … pull --ff-only` / the top-bar `⇅`. We only report state and the command.
- Before pushing, confirm the commit lands on top of `origin`, not merely that it applied — stale-base commits silently revert newer changes. Since the land rewrite, `land` itself fetches/rebases; don't hand-roll it.
- When a fix appears to do nothing, verify the running process + asset path before theorising; get evidence from real seams. Small throwaway runs that write no files are fine.
- Don't touch dependency tree/lockfile unasked — offer options + a recommendation.
- **Author filter:** only our-author commits count in "what's missing from branch" sweeps.
- Ask before validation suites, except where an approved plan already authorised them.
- Small-file rule: split rather than grow a file past ~hundreds of lines.
- Mutation-check new tests: confirm each fails without its fix.

## Phantom "Thinking…" / resurrect fix — implemented, uncommitted
Selecting an `in_progress`/`review` card after a runtime restart ran resurrect → `startTaskSession({ resume: true })`. For the native Cline agent that resume was broken at two layers:
1. **Empty prompt** (`resolveTaskSessionPrompt` leaves empty prompts untouched) → `shouldSendInitialTurn` false → no turn, no model call; the summary was rebuilt from `createDefaultSummary`, dropping `GIT_STATUS`/`KANBAN_STATUS`, final-message line, warning, context figures and turn checkpoints.
2. The SDK still created a real session; `@clinebot/core` upserts every new session row as `status: "running"` and emits `{type:"status"}`, which `cline-event-adapter` promoted to `running` — nothing ever settled it. `showAgentProgressIndicator = state === "running"` left the spinner/"Thinking…" forever, the composer offered Pause, and a reply was **steered** into a nonexistent turn.
- `runtime.sendTaskChatMessage` already cold-starts a persisted session on first send, so the eager resume bought nothing.
- **Fix 1:** `src/cline-sdk/cline-event-adapter.ts` — a session-status event no longer promotes a settled summary to `running`; only real turn activity does. (Alone kills the phantom spinner and phantom steer.)
- **Fix 2:** `web-ui/src/components/card-detail-view.tsx` — `useTaskSessionResurrect` skipped when the native chat owns the card, so a review card waits for the user. A **CLI terminal is still resumed** on selection, because a PTY can't be typed into without a live process.
- **Fix 3:** new `src/cline-sdk/session-summary-carry.ts` + `startTaskSession` — a rebuilt summary keeps the agent's last report, activity line, warning, context figures and turn checkpoints on **both** rebuild paths. Spend travels separately as `carriedCostUsd` (no double counting).
- Docs: `AGENTS.md` (two entries, corrected resurrect rule), `STRUCTURE.md` (detail-view invariants + module list), `TODO.md` (Shipped + two future improvements), `IMPLEMENT.md` cleared.
- **Runtime code → needs `npm run build` + `kanban` restart** before live; a stale `web-ui/dist` alone only needs `npm run web:build`.

## Land & memory sync — implemented, committed (`6fd0ab37`, 59 files); push rejected
Root cause: three faults, one theme — project memory was a second writer on a shared branch with no memory-aware handling anywhere.
- **Failure A — `land` could never succeed twice:** `src/workspace/task-land.ts:117` pushed `HEAD:refs/heads/<base>` with no fetch/integration. The worktree is `--detach`ed from base at time *T*; once anything pushes to `origin/<base>`, HEAD is a non-ancestor → deterministic rejection. `runtime-config.ts:123` then said "run it once more" (can't change HEAD) while the contract forbade manual remedies. `task-land.ts:122` also reported `gitStatus: "uncommitted"` for committed work.
- **Failure B — `⇅` failed because of memory commits:** `project-memory-commit.ts` amended the previous memory commit while unpushed (`isHeadCommitPushed` → `isHeadProjectMemoryCommit`), so the checkout permanently carried one unpushed `.kanban/memory.md` commit → `ahead=1, behind=1` → diverged (`base-branch-divergence-control.tsx:30-33`); rebase conflicted on `.kanban/memory.md` every time → `reconcile-conflicted`.
- **Second half:** `project-memory-consolidation.ts:180/193` writes then commits, but `commitProjectMemory` **skipped** on `git_operation_in_progress` or `memory_ignored_by_git`, leaving memory dirty/untracked, which blocks the fast-forward. `git stash push --include-untracked` does not cover ignored files, so the stash ladder couldn't help — circular: memory blocked sync, sync blocked the memory commit.

### Implemented pieces
- **`land` rewrite:** `src/workspace/task-land.ts` (orchestration) + `task-land-commit.ts` (`index.lock`-retrying commit) + `task-land-integration.ts` (fetch → ancestor check → rebase → push, resume, abort, Kanban-file conflict resolution, conflict-marker guard). Non-Kanban conflicts are left **paused** in the worktree with `conflictFiles`; the next `land` resumes; `kanban task land --abort` unwinds. Only the disposable task worktree is rebased — the user checkout never.
- `workspace.landTask` targets the **card's `baseRef`**, reports honest `gitStatus`, retries integration once on concurrent landings; contract gained `conflicted`/`aborted`/`conflictFiles`/`rebased` + `--abort` (`api-contract.ts`, `api-validation.ts`, `workspace-api.ts`, `commands/task.ts` + help).
- **Memory merge:** `src/memory/project-memory-merge.ts` — model 3-way merge via `sdk-provider-boundary.ts` (`runSdkOneShotCompletion`); `src/memory/*` never imports `@clinebot/*`. Deterministic union only when no model is configured; over the byte budget uses existing `compactCurrentMemory`. Prompt editable in Settings → Memory via `memory.getPrompts`/`memory.savePrompts`; implemented key `mergePrompt` in `~/.cline/kanban/memory-defaults.json`. The `.git/info/attributes` `merge=union` idea is rejected.
- **Memory-only push:** `src/memory/memory-only-push.ts` — fetch; `git rev-list origin/<base>..HEAD --name-only` ⊆ `.kanban/**`; nothing else between origin and HEAD; fast-forward push. If origin's tip is itself memory-only, squash via amend + `--force-with-lease <exact fetched sha>`, gated on `memorySquashOnOrigin` and on every ahead commit being Kanban's. Caveat: another checkout that already pulled it will diverge — harmless because memory-only divergence auto-rebases.
- **Memory-aware sync:** `memory-path-scope.ts` classifies `.kanban/**` for push *and* divergence; `memory-safe-checkout.ts` carries pending memory through a branch move (wired into `syncBaseBranchCheckout`, `reconcileBaseBranchDivergence`, `landTaskWork`); `project-memory-commit.ts` force-adds ignored-but-tracked memory and still commits a leftover dirty file with no model call. Memory conflicts resolve inside `land`; `⇅` auto-hands conflicting rebases to the agent.
- **Settings, default on and switchable:** `landAutoRebase`; `autoRebaseMemoryOnlyDivergence` (separate from `autoRebaseDivergedBranch`, default off); `memorySquashOnOrigin`; `agentAssistedBranchReconcile` flipped on and widened to "resolve a conflicting rebase with an agent" (replaces a separate `landAgentResolve` knob). UI/schema/defaults in `branch-sync-settings-section.tsx`, `runtime-settings-dialog.tsx`, web-ui fixtures.
- **Instructions:** new default commit prompt (conflict loop, no "run it once more", landing is not a perimeter violation), old default registered in `legacy-default-prompt-templates.ts` for migration, `task-worktree-contract.ts` updated, "task branch" → "task worktree" in `task-status-marker.ts` and `git-status-pill.tsx`.
- **Acceptance criterion:** `land` must never fail or stall on `.kanban/**`; memory conflicts resolve inside `land`; sync carries local memory through a branch move instead of stashing it into a conflict. Keep `consolidationEnabled` on and fix it.
- **Gotcha that bit us:** the always-on Kanban process runs the *old* land code, so it rejects the very commit that fixes it. A land rewrite only takes effect after the running app is rebuilt/restarted.

## Worktree base ref display — implemented, uncommitted
- **Root cause:** the base ref was never *missing*, it was **never rendered**. Task worktrees are `git worktree add --detach`, so `branch` is `null` and surfaces degrade to a bare hash (`reviewRefLabel = branch ?? headCommit.slice(0,8) ?? "HEAD"`; top bar fell back to `headCommit.slice(0,8) ?? "initializing"`). `card.baseRef` (and its workspace-metadata copy) was already in the browser.
- **New `web-ui/src/components/shared/base-ref-label.tsx`** — `BaseRefLabel`: ref as plain selectable text (optional branch glyph, optional `on` prefix, nothing for empty ref), one shared explanation.
- `board-card.tsx` (covers home board *and* detail sidebar): worktree line keeps base ref + head hash, e.g. `…/worktrees/5c807/kanban ⑂ rkc-custom @3f9ab21c (2 files +4 -1)`; cards without a worktree line (backlog, Done with unknown project path) get a compact muted `⑂ <baseRef>` row. Static string, no fetch — cards stay O(1).
- `top-bar.tsx`: `on <baseRef>` beside the selected task's ref; label also falls back to `taskWorkspaceInfo.headCommit`, not only the snapshot, so an open task no longer renders "initializing".
- `card-detail-view.tsx`: a `shrink-0` "Worktree base ref" band above the card list; `ColumnContextPanel` keeps owning scroll/height.
- **Gotcha:** Radix `ui/tooltip` **throws without a `TooltipProvider`** (failed 26 card tests). `BaseRefLabel` uses a native `title`, matching `git-status-pill.tsx`, so it renders in any row and stays copy-friendly.
- Tests: `base-ref-label.test.tsx` (6) + base-ref cases in `board-card`, `top-bar` (store-mocked metadata), `card-detail-view`.
- Docs: `STRUCTURE.md` → "Worktree base ref" section with invariants; `AGENTS.md` → detached-worktree note. No runtime code → no restart; UI appears after `npm run web:build` (or `npm run web:dev` from this worktree against the live runtime).

## Commands & validation
- `npm run typecheck`, `npm run lint`, `npm run test:fast`, `npx vitest run test/runtime`, `npm --prefix web-ui run typecheck`, web-ui vitest, `biome check` on touched files.
- Latest green: runtime **1060 passed / 108 files** (`test:fast`); web-ui **700 passed / 98 files** + typecheck clean; biome clean on all touched files. (Older counts: 1027 runtime, 689/97 and 678 pre-base-ref — superseded.)
- Landing a task from this worktree: `kanban task land` (commits, integrates, pushes to base, fast-forwards the user checkout).

## Session state / open items
- Land/memory rewrite committed as `6fd0ab37` (59 files) but **push rejected** — the running Kanban still has the old land code. After the user reconciles/rebuilds and restarts Kanban, re-running `kanban task land` should integrate `origin/rkc-custom` and push for real.
- Phantom-"Thinking…" fix (9 touched files incl. new `session-summary-carry.ts`) is **not committed or landed**; land offer outstanding. Requires `npm run build` + `kanban` restart to be live.
- Base-ref display work (10 modified + 2 new files) is **not committed**; land offer outstanding, user may prefer `npm run web:dev` first.
- **`TODO.md` was overwritten** (was ~74 KB of backlog, now this task's phase checklist); recoverable via `git show 8c597b15:TODO.md` — restore only on request.
- `.kanban/memory.md` in the user's checkout has an uncommitted memory change deliberately left for the user.
